// Zero-dependency cross-encoder HTTP /v1/rerank client (default OFF + 4s timeout + unweighted Cormack RRF(k=60) fusion)
import { packRerankCandidates } from './rerank-pack.mjs';

const TRUE_RE = /^(?:1|true|yes|on)$/i;
const CORMACK_RRF_K = 60;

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
  const model = String(opts.rerankerModel ?? process.env.COCKPIT_RERANKER_MODEL ?? 'Qwen3-Reranker-0.6B').trim();
  const apiKey = String(opts.rerankerApiKey ?? process.env.COCKPIT_RERANKER_API_KEY ?? '').trim();
  const timeoutMs = parsePosIntEnv(opts.rerankTimeoutMs ?? process.env.COCKPIT_RERANKER_TIMEOUT_MS, 4000, 100, 30000);
  const topN = parsePosIntEnv(opts.rerankTop ?? process.env.COCKPIT_RERANKER_TOP_N, 50, 1, 100);
  return { enabled, url, model, apiKey, timeoutMs, topN };
}

function extractRerankItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.results)) return payload.results;
  if (payload && Array.isArray(payload.data)) return payload.data;
  return null;
}

export function fuseRerankScoresRrf(slice, rawItems) {
  const items = Array.isArray(slice) ? slice : [];
  const rerankByIdx = new Map();
  for (const item of Array.isArray(rawItems) ? rawItems : []) {
    const idx = Number(item?.index);
    const score = Number(item?.relevance_score ?? item?.score);
    if (Number.isInteger(idx) && idx >= 0 && idx < items.length && Number.isFinite(score)) {
      rerankByIdx.set(idx, score);
    }
  }
  if (rerankByIdx.size === 0) return null;

  // Order slice indices by cross-encoder score DESC to derive rerankRank = 1..N
  const rerankOrder = items
    .map((_, idx) => ({ idx, ceScore: rerankByIdx.has(idx) ? rerankByIdx.get(idx) : -Infinity }))
    .sort((a, b) => b.ceScore - a.ceScore || a.idx - b.idx);
  const rerankRankByIdx = new Map(rerankOrder.map((entry, pos) => [entry.idx, pos + 1]));

  // Unweighted Cormack RRF(k=60) between initial retrieval rank and cross-encoder rank (zero magic blend weights)
  const reranked = items.map((item, idx) => {
    const baseRank = idx + 1;
    const ceRank = rerankRankByIdx.get(idx) || items.length;
    const rrfScore = 1 / (CORMACK_RRF_K + baseRank) + 1 / (CORMACK_RRF_K + ceRank);
    return {
      ...item,
      score: Number(rrfScore.toFixed(6)),
      rerankScore: Number((rerankByIdx.get(idx) ?? 0).toFixed(6)),
      _ceRank: ceRank
    };
  });
  reranked.sort((a, b) => b.score - a.score || a._ceRank - b._ceRank || String(a.file || '').localeCompare(String(b.file || '')));
  return reranked.map(({ _ceRank, ...restFields }) => restFields);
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

    const cleaned = fuseRerankScoresRrf(slice, rawItems);
    if (!cleaned) {
      return { applied: false, candidates: list, rerankFallbackReason: 'empty_scores' };
    }
    return { applied: true, model: cfg.model, candidates: [...cleaned, ...rest] };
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
