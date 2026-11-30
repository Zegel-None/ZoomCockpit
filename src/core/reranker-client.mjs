// 零依赖跨编码器 HTTP /v1/rerank 客户端（默认关闭 + 4s 硬超时 + 任意异常静默回退默认档，<= 150 行）
import { packRerankCandidates } from './rerank-pack.mjs';

const TRUE_RE = /^(?:1|true|yes|on)$/i;

function parsePosIntEnv(raw, fallback, min = 1, max = 60000) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(max, Math.floor(n));
}

export function resolveRerankerConfig(opts = {}) {
  const envEnabled = TRUE_RE.test(String(process.env.COCKPIT_RERANKER_ENABLED || '').trim());
  const enabled = opts.rerank === false ? false : (opts.rerank === true ? true : envEnabled);
  const url = String(opts.rerankerUrl ?? process.env.COCKPIT_RERANKER_URL ?? '').trim();
  const model = String(opts.rerankerModel ?? process.env.COCKPIT_RERANKER_MODEL ?? 'bge-reranker-v2-m3').trim();
  const apiKey = String(opts.rerankerApiKey ?? process.env.COCKPIT_RERANKER_API_KEY ?? '').trim();
  const timeoutMs = parsePosIntEnv(opts.rerankTimeoutMs ?? process.env.COCKPIT_RERANKER_TIMEOUT_MS, 4000, 100, 30000);
  const topN = parsePosIntEnv(opts.rerankTop ?? process.env.COCKPIT_RERANKER_TOP_N, 50, 1, 100);
  const blendWeight = Number.isFinite(opts.blendWeight) ? Math.max(0, Math.min(1, opts.blendWeight)) : 0.75;
  return { enabled, url, model, apiKey, timeoutMs, topN, blendWeight };
}

function extractRerankItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.results)) return payload.results;
  if (payload && Array.isArray(payload.data)) return payload.data;
  return null;
}

function normalizeScores(values) {
  if (values.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (span <= 1e-12) return values.map((v) => (v > 0 ? 1 : 0));
  return values.map((v) => (v - min) / span);
}

export async function rerankCandidatesWithApi(projectRoot, query, candidates, opts = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  const cfg = resolveRerankerConfig(opts);
  if (!cfg.enabled) return { applied: false, candidates: list };
  if (list.length <= 1) return { applied: false, candidates: list };
  if (!cfg.url) {
    return { applied: false, candidates: list, rerankFallbackReason: 'missing_reranker_url' };
  }

  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { applied: false, candidates: list, rerankFallbackReason: 'fetch_unavailable' };
  }

  const { slice, documents } = packRerankCandidates(projectRoot, list, query, {
    maxChars: opts.maxSnippetChars ?? 1200,
    topN: cfg.topN,
    handle: opts.handle || null
  });
  const rest = list.slice(slice.length);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), cfg.timeoutMs);
  timer.unref?.();

  try {
    const headers = { 'content-type': 'application/json' };
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetchImpl(cfg.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        query: String(query || ''),
        documents,
        top_n: documents.length,
        return_documents: false
      }),
      signal: controller.signal
    });
    if (!res || !res.ok) {
      return { applied: false, candidates: list, rerankFallbackReason: `http_${res?.status || 'error'}` };
    }
    const payload = await res.json();
    const rawItems = extractRerankItems(payload);
    if (!rawItems || rawItems.length === 0) {
      return { applied: false, candidates: list, rerankFallbackReason: 'invalid_response' };
    }

    const rerankByIdx = new Map();
    for (const item of rawItems) {
      const idx = Number(item?.index);
      const score = Number(item?.relevance_score ?? item?.score);
      if (Number.isInteger(idx) && idx >= 0 && idx < slice.length && Number.isFinite(score)) {
        rerankByIdx.set(idx, score);
      }
    }
    if (rerankByIdx.size === 0) {
      return { applied: false, candidates: list, rerankFallbackReason: 'empty_scores' };
    }

    const rawRerankArr = slice.map((_, idx) => (rerankByIdx.has(idx) ? rerankByIdx.get(idx) : -1e9));
    const validMin = Math.min(...rerankByIdx.values());
    const filledRerank = rawRerankArr.map((v) => (v === -1e9 ? validMin - 1 : v));
    const normRerank = normalizeScores(filledRerank);
    const normBase = normalizeScores(slice.map((c) => Number(c.score || 0)));
    const w = cfg.blendWeight;

    const reranked = slice.map((item, idx) => ({
      ...item,
      score: Number((w * normRerank[idx] + (1 - w) * normBase[idx]).toFixed(6)),
      rerankScore: Number((rerankByIdx.get(idx) ?? 0).toFixed(6))
    }));
    reranked.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    return { applied: true, model: cfg.model, candidates: [...reranked, ...rest] };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError' || String(err?.message || '').includes('timeout');
    return {
      applied: false,
      candidates: list,
      rerankFallbackReason: isTimeout ? 'timeout' : 'network_error'
    };
  } finally {
    clearTimeout(timer);
  }
}
