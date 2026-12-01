// 100% Local Offline Dual-Model Neural Engine (Static Multilingual Embeddings + INT8 Cross-Encoder Reranker)
// Strict runtime guarantee: allowRemoteModels = false during all query/index operations; network is ONLY used in explicit setup.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { sha256 } from '../shared/hash.mjs';
import { CK_CACHE_SCHEMA, touchAndPruneCacheDir } from './cockpit-cache.mjs';
import { packRerankCandidates } from './rerank-pack.mjs';
import { fuseRerankScoresRrf } from './reranker-client.mjs';

export const STATIC_EMBED_MODEL_ID = 'minishlab/potion-multilingual-128m-onnx';
export const CROSS_RERANK_MODEL_ID = 'jinaai/jina-reranker-v2-base-multilingual';
export const DEFAULT_HF_MIRRORS = [
  'https://hf-mirror.com',
  'https://huggingface.co'
];

const VEC_ENGINE_VERSION = 'zc-vec-v1';
const VEC_MEM_HANDLES = new Map();
const VEC_MEM_MAX = 12;
const LARGE_REPO_VEC_FAST_THRESHOLD = 400;
const VEC_WARM_SYNC_WINDOW_MS = 2500;
const MAX_CARD_READ_BYTES = 24576;
const FALSE_ENV_RE = /^(?:0|false|no|off|disabled)$/i;

let cachedSqliteCtor = undefined;
let unifiedOrtMod = undefined;
let staticSessionPromise = null;
let rerankerSessionPromise = null;
let lastStaticError = null;
let lastRerankerError = null;

function getDatabaseSyncCtor() {
  if (cachedSqliteCtor !== undefined) return cachedSqliteCtor;
  const origEmit = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    const msg = typeof warning === 'string' ? warning : warning?.message || '';
    if (!msg.includes('SQLite')) return origEmit.call(process, warning, ...rest);
  };
  try {
    cachedSqliteCtor = createRequire(import.meta.url)('node:sqlite')?.DatabaseSync || null;
  } catch {
    cachedSqliteCtor = null;
  }
  return cachedSqliteCtor;
}

export function resolveLocalModelsDir(customDir = null) {
  if (customDir) return resolve(customDir);
  const envDir = process.env.COCKPIT_MODEL_CACHE_DIR;
  if (envDir) return resolve(envDir);
  return join(homedir(), '.cache', 'zoom-cockpit', 'models');
}

const TRUE_ENV_RE = /^(?:1|true|yes|on|enabled)$/i;

export function isLocalModelsRuntimeEnabled(opts = {}) {
  if (opts.localModels === false || (opts.rerank === false && opts.semanticRecall === false)) return false;
  const rawLocal = String(process.env.COCKPIT_LOCAL_MODELS || '').trim();
  const rawEnable = String(process.env.COCKPIT_ENABLE_ONNX || '').trim();
  if (rawLocal && FALSE_ENV_RE.test(rawLocal)) return false;
  if (rawEnable && FALSE_ENV_RE.test(rawEnable)) return false;
  if (opts.localModels === true || opts.rerank === true || opts.semanticRecall === true) return true;
  if (rawEnable && TRUE_ENV_RE.test(rawEnable)) return true;
  if (rawLocal && TRUE_ENV_RE.test(rawLocal)) return true;
  return false;
}

function findOnnxFileInModelDir(modelDir) {
  if (!existsSync(modelDir)) return null;
  const preferred = [
    'onnx/model_quantized.onnx',
    'onnx/model_int8.onnx',
    'onnx/model_uint8.onnx',
    'onnx/model_q8.onnx',
    'onnx/model_fp16.onnx',
    'onnx/model.onnx',
    'model_quantized.onnx',
    'model_int8.onnx',
    'model.onnx'
  ];
  for (const rel of preferred) {
    const abs = join(modelDir, rel);
    try {
      if (existsSync(abs) && statSync(abs).size > 1024) {
        return { relPath: rel, absPath: abs, dtype: inferDtypeFromFilename(rel) };
      }
    } catch { /* ignore */ }
  }
  return null;
}

function inferDtypeFromFilename(relPath) {
  if (relPath.includes('_quantized') || relPath.includes('_q8')) return 'q8';
  if (relPath.includes('_int8')) return 'int8';
  if (relPath.includes('_uint8')) return 'uint8';
  if (relPath.includes('_fp16')) return 'fp16';
  return 'fp32';
}

function hasValidTokenizerFiles(modelDir) {
  return existsSync(join(modelDir, 'tokenizer.json')) && existsSync(join(modelDir, 'config.json'));
}

export function checkLocalModelsStatus(customDir = null) {
  const modelsDir = resolveLocalModelsDir(customDir);
  const embedDir = join(modelsDir, ...STATIC_EMBED_MODEL_ID.split('/'));
  const rerankDir = join(modelsDir, ...CROSS_RERANK_MODEL_ID.split('/'));
  const embedOnnx = findOnnxFileInModelDir(embedDir);
  const rerankOnnx = findOnnxFileInModelDir(rerankDir);
  const embedReady = Boolean(embedOnnx && hasValidTokenizerFiles(embedDir));
  const rerankReady = Boolean(rerankOnnx && hasValidTokenizerFiles(rerankDir));

  return {
    modelsDir,
    ready: embedReady && rerankReady,
    staticEmbed: {
      modelId: STATIC_EMBED_MODEL_ID,
      ready: embedReady,
      dir: embedDir,
      onnxFile: embedOnnx?.relPath || null,
      dtype: embedOnnx?.dtype || null
    },
    crossReranker: {
      modelId: CROSS_RERANK_MODEL_ID,
      ready: rerankReady,
      dir: rerankDir,
      onnxFile: rerankOnnx?.relPath || null,
      dtype: rerankOnnx?.dtype || null
    },
    ...(lastStaticError ? { lastStaticError } : {}),
    ...(lastRerankerError ? { lastRerankerError } : {})
  };
}

export function resolveOptimalExecutionDevice() {
  const forced = String(process.env.COCKPIT_ONNX_DEVICE || '').trim().toLowerCase();
  if (forced) return { primary: forced, fallback: 'cpu', threads: computeOptimalThreads() };
  const threads = computeOptimalThreads();
  if (process.platform === 'win32') {
    return { primary: 'dml', fallback: 'cpu', threads };
  }
  return { primary: 'cpu', fallback: 'cpu', threads };
}

function computeOptimalThreads() {
  const envT = Number(process.env.COCKPIT_ONNX_THREADS || 0);
  if (Number.isInteger(envT) && envT > 0) return Math.min(16, envT);
  const cores = typeof availableParallelism === 'function' ? availableParallelism() : 4;
  return Math.max(2, Math.min(8, cores - 1));
}

async function loadTransformersStrictOffline(modelsDir) {
  const mod = await import('@huggingface/transformers');
  const { env, LogLevel } = mod;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = modelsDir.endsWith('/') || modelsDir.endsWith('\\') ? modelsDir : `${modelsDir}/`;
  env.useFSCache = false;
  env.logLevel = LogLevel.ERROR;
  return mod;
}

/**
 * Resolves `onnxruntime-node` from `@huggingface/transformers`'s module graph first so Node never loads
 * two different `libonnxruntime` / `onnxruntime.dll` native binaries into the same process (`ERR_DLOPEN_FAILED`).
 */
async function loadUnifiedOnnxAndTransformers(modelsDir) {
  const tfMod = await loadTransformersStrictOffline(modelsDir);
  if (!unifiedOrtMod) {
    const rootReq = createRequire(import.meta.url);
    try {
      const tfEntry = rootReq.resolve('@huggingface/transformers');
      const tfReq = createRequire(tfEntry);
      const rawOrt = tfReq('onnxruntime-node');
      unifiedOrtMod = rawOrt.default || rawOrt;
    } catch {
      const rawOrt = await import('onnxruntime-node');
      unifiedOrtMod = rawOrt.default || rawOrt;
    }
  }
  return { tfMod, ort: unifiedOrtMod };
}

function encodeTensorFeed(ort, encodedField, fallbackBatchLen, fallbackSeqLen) {
  if (encodedField?.ort_tensor) return encodedField.ort_tensor;
  if (encodedField?.data && encodedField?.dims) {
    return new ort.Tensor(encodedField.type || 'int64', encodedField.data, encodedField.dims);
  }
  const zeros = new BigInt64Array(Math.max(1, fallbackBatchLen * fallbackSeqLen));
  return new ort.Tensor('int64', zeros, [fallbackBatchLen, fallbackSeqLen]);
}

async function getStaticEmbedPipeline(customDir = null) {
  if (!customDir && !isLocalModelsRuntimeEnabled()) return null;
  const status = checkLocalModelsStatus(customDir);
  if (!status.staticEmbed.ready) return null;
  if (!customDir && staticSessionPromise) return staticSessionPromise;

  const loader = (async () => {
    try {
      const { tfMod: { AutoTokenizer }, ort } = await loadUnifiedOnnxAndTransformers(status.modelsDir);
      const tokenizer = await AutoTokenizer.from_pretrained(STATIC_EMBED_MODEL_ID, {
        local_files_only: true
      });
      const hw = resolveOptimalExecutionDevice();
      const onnxAbs = join(status.staticEmbed.dir, status.staticEmbed.onnxFile);
      const session = await ort.InferenceSession.create(onnxAbs, {
        executionProviders: ['cpu'],
        intraOpNumThreads: hw.threads,
        graphOptimizationLevel: 'all'
      });
      lastStaticError = null;
      return { tokenizer, session, ort, modelId: STATIC_EMBED_MODEL_ID };
    } catch (err) {
      lastStaticError = err?.message || String(err);
      if (!customDir) staticSessionPromise = null;
      return null;
    }
  })();

  if (!customDir) staticSessionPromise = loader;
  return loader;
}

async function getCrossRerankerPipeline(customDir = null) {
  if (!customDir && !isLocalModelsRuntimeEnabled()) return null;
  const status = checkLocalModelsStatus(customDir);
  if (!status.crossReranker.ready) return null;
  if (!customDir && rerankerSessionPromise) return rerankerSessionPromise;

  const loader = (async () => {
    try {
      const { tfMod: { AutoTokenizer, AutoModelForSequenceClassification }, ort } = await loadUnifiedOnnxAndTransformers(status.modelsDir);
      const tokenizer = await AutoTokenizer.from_pretrained(CROSS_RERANK_MODEL_ID, {
        local_files_only: true
      });
      const hw = resolveOptimalExecutionDevice();
      const dtype = status.crossReranker.dtype || 'q8';
      const onnxAbs = join(status.crossReranker.dir, status.crossReranker.onnxFile);
      const tryDevices = (hw.primary === 'dml' && (dtype === 'fp16' || dtype === 'fp32'))
        ? ['dml', 'cpu']
        : (hw.primary === 'dml' && process.env.COCKPIT_ONNX_DEVICE === 'dml' ? ['dml', 'cpu'] : ['cpu']);

      for (const dev of tryDevices) {
        try {
          const model = await AutoModelForSequenceClassification.from_pretrained(CROSS_RERANK_MODEL_ID, {
            local_files_only: true,
            dtype,
            device: dev,
            session_options: {
              intraOpNumThreads: hw.threads,
              graphOptimizationLevel: 'all'
            }
          });
          lastRerankerError = null;
          return {
            tokenizer,
            model,
            session: null,
            ort,
            dtype,
            device: dev,
            modelId: CROSS_RERANK_MODEL_ID
          };
        } catch (err) {
          lastRerankerError = err?.message || String(err);
        }
      }

      // Direct ORT session fallback handles custom architectures (e.g. XLMRobertaFlashForSequenceClassification) or non-standard ONNX paths
      for (const dev of tryDevices) {
        try {
          const providers = dev === 'dml' ? ['dml', 'cpu'] : ['cpu'];
          const session = await ort.InferenceSession.create(onnxAbs, {
            executionProviders: providers,
            intraOpNumThreads: hw.threads,
            graphOptimizationLevel: 'all'
          });
          lastRerankerError = null;
          return {
            tokenizer,
            model: null,
            session,
            ort,
            dtype,
            device: dev,
            modelId: CROSS_RERANK_MODEL_ID
          };
        } catch (err) {
          lastRerankerError = err?.message || String(err);
        }
      }

      if (!customDir) rerankerSessionPromise = null;
      return null;
    } catch (err) {
      lastRerankerError = err?.message || String(err);
      if (!customDir) rerankerSessionPromise = null;
      return null;
    }
  })();

  if (!customDir) rerankerSessionPromise = loader;
  return loader;
}

function l2NormalizeFloat32(vec, offset, dim) {
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    const v = vec[offset + i];
    normSq += v * v;
  }
  const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i++) out[i] = vec[offset + i] * inv;
  return out;
}

function quantizeUnitVecToInt8(unitVec) {
  const q = new Int8Array(unitVec.length);
  for (let i = 0; i < unitVec.length; i++) {
    const scaled = Math.round(unitVec[i] * 127);
    q[i] = scaled > 127 ? 127 : (scaled < -127 ? -127 : scaled);
  }
  return q;
}

export async function embedTextsStatic(texts, { maxChars = 768, modelsDir = null } = {}) {
  if (!Array.isArray(texts) || texts.length === 0) return null;
  const pipe = await getStaticEmbedPipeline(modelsDir);
  if (!pipe) return null;
  const { tokenizer, session, ort } = pipe;
  const inputNames = session.inputNames || ['input_ids'];
  const usesOffsets = inputNames.includes('offsets');
  const results = [];
  const batchSize = 128;

  for (let start = 0; start < texts.length; start += batchSize) {
    const batch = texts.slice(start, start + batchSize).map((t) => String(t || '').slice(0, maxChars));
    let feeds = {};

    if (usesOffsets) {
      // Model2Vec EmbeddingBag flat input_ids + offsets signature
      const flatIds = [];
      const offsets = new BigInt64Array(batch.length);
      for (let i = 0; i < batch.length; i++) {
        offsets[i] = BigInt(flatIds.length);
        const rawIds = tokenizer.encode(batch[i]).slice(0, 256);
        const safeIds = rawIds.length > 0 ? rawIds : [0];
        for (const id of safeIds) flatIds.push(BigInt(id));
      }
      const idArr = BigInt64Array.from(flatIds.length > 0 ? flatIds : [0n]);
      feeds.input_ids = new ort.Tensor('int64', idArr, [idArr.length]);
      feeds.offsets = new ort.Tensor('int64', offsets, [offsets.length]);
    } else {
      const encoded = await tokenizer(batch, {
        padding: true,
        truncation: true,
        max_length: 256
      });
      const seqLen = encoded.input_ids?.dims?.[1] || 1;
      for (const name of inputNames) {
        feeds[name] = encodeTensorFeed(ort, encoded[name], batch.length, seqLen);
      }
    }

    const outMap = await session.run(feeds);
    const firstOut = outMap[session.outputNames[0]];
    const dims = firstOut.dims;
    const data = firstOut.data;

    if (dims.length === 2) {
      const [bSize, dim] = dims;
      for (let b = 0; b < bSize; b++) {
        results.push(l2NormalizeFloat32(data, b * dim, dim));
      }
    } else if (dims.length === 3) {
      const [bSize, seqLen, dim] = dims;
      for (let b = 0; b < bSize; b++) {
        const pooled = new Float32Array(dim);
        for (let s = 0; s < seqLen; s++) {
          const base = (b * seqLen + s) * dim;
          for (let d = 0; d < dim; d++) pooled[d] += data[base + d];
        }
        for (let d = 0; d < dim; d++) pooled[d] /= Math.max(1, seqLen);
        results.push(l2NormalizeFloat32(pooled, 0, dim));
      }
    }
  }
  return results;
}

function buildCompactSemanticCard(projectRoot, file) {
  const abs = join(projectRoot, file);
  let head = '';
  try {
    const st = statSync(abs);
    if (st.size > 0) {
      const raw = readFileSync(abs, 'utf8').slice(0, MAX_CARD_READ_BYTES);
      const lines = raw.split(/\r?\n/);
      const picked = [];
      for (let i = 0; i < Math.min(lines.length, 90); i++) {
        const t = lines[i].trim();
        if (!t) continue;
        if (
          i < 12
          || /^(?:export\s+|pub\s+|public\s+|private\s+|protected\s+|async\s+|def\s+|class\s+|function\s+|func\s+|fn\s+|interface\s+|struct\s+|trait\s+|enum\s+|type\s+)/.test(t)
          || /^(?:\/\/|#|\/\*|\*+|"""|''')/.test(t)
        ) {
          picked.push(t.slice(0, 120));
          if (picked.length >= 18) break;
        }
      }
      head = picked.join('\n');
    }
  } catch { /* ignore unreadable */ }
  return `${file}\n${head}`.slice(0, 768);
}

function openRepoVecDb(projectRoot) {
  const DatabaseSync = getDatabaseSyncCtor();
  if (!DatabaseSync || !projectRoot || !existsSync(projectRoot)) return null;
  const root = resolve(projectRoot);
  const cached = VEC_MEM_HANDLES.get(root);
  if (cached) return cached;

  const baseDir = process.env.COCKPIT_VEC_CACHE_DIR
    || join(tmpdir(), `zoom-cockpit-vec-${CK_CACHE_SCHEMA}-${VEC_ENGINE_VERSION}`);
  try {
    mkdirSync(baseDir, { recursive: true });
    touchAndPruneCacheDir(baseDir);
    const dbPath = join(baseDir, `vec-${sha256(root).slice(0, 16)}.db`);
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS file_vecs (
        file TEXT PRIMARY KEY,
        mtime_ms REAL NOT NULL,
        size INTEGER NOT NULL,
        dim INTEGER NOT NULL,
        qvec BLOB NOT NULL
      );
    `);
    if (VEC_MEM_HANDLES.size >= VEC_MEM_MAX) {
      const oldest = VEC_MEM_HANDLES.keys().next().value;
      if (oldest !== undefined) {
        try { VEC_MEM_HANDLES.get(oldest)?.db?.close(); } catch { /* ignore */ }
        VEC_MEM_HANDLES.delete(oldest);
      }
    }
    const entry = { db, root, memRows: null, lastSyncAtMs: 0 };
    VEC_MEM_HANDLES.set(root, entry);
    return entry;
  } catch {
    return null;
  }
}

export function closeAllVecHandles() {
  for (const [, h] of VEC_MEM_HANDLES.entries()) {
    try { h?.db?.close(); } catch { /* ignore */ }
  }
  VEC_MEM_HANDLES.clear();
}

/**
 * Stage 2B: 100% Local Offline Static Multilingual Semantic Recall (`potion-multilingual-128m-onnx`).
 * Aligns Chinese/mixed natural-language descriptions directly with English source code identifiers & docstrings.
 * Automatically no-ops cleanly if local ONNX weights are not installed yet.
 */
export async function searchRepoStaticSemantic(projectRoot, query, files, opts = {}) {
  if (!isLocalModelsRuntimeEnabled(opts) || !projectRoot || !Array.isArray(files) || files.length === 0) {
    return { applied: false, ranked: [] };
  }
  const pipe = await getStaticEmbedPipeline();
  if (!pipe) return { applied: false, ranked: [] };
  const handle = openRepoVecDb(projectRoot);
  if (!handle) return { applied: false, ranked: [] };

  let byFile = handle.memRows;
  if (!byFile) {
    const existingRows = handle.db.prepare('SELECT file, mtime_ms, size, dim, qvec FROM file_vecs').all();
    byFile = new Map();
    for (const r of existingRows) {
      byFile.set(r.file, {
        mtimeMs: Number(r.mtime_ms),
        size: Number(r.size),
        dim: Number(r.dim),
        qvec: new Int8Array(r.qvec.buffer, r.qvec.byteOffset, r.qvec.byteLength)
      });
    }
    handle.memRows = byFile;
  }

  const nowMs = Date.now();
  const skipStatScan = files.length >= LARGE_REPO_VEC_FAST_THRESHOLD
    && nowMs - handle.lastSyncAtMs < VEC_WARM_SYNC_WINDOW_MS
    && files.every((f) => byFile.has(f));

  const stale = [];
  if (!skipStatScan) {
    for (const file of files) {
      try {
        const st = statSync(join(projectRoot, file));
        const prev = byFile.get(file);
        if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
          stale.push({ file, mtimeMs: st.mtimeMs, size: st.size });
        }
      } catch { /* skip missing */ }
    }
    if (stale.length === 0) handle.lastSyncAtMs = nowMs;
  }

  if (stale.length > 0) {
    const cards = stale.map((s) => buildCompactSemanticCard(projectRoot, s.file));
    const vecs = await embedTextsStatic(cards);
    if (vecs && vecs.length === stale.length) {
      const upsert = handle.db.prepare(
        'INSERT OR REPLACE INTO file_vecs (file, mtime_ms, size, dim, qvec) VALUES (?, ?, ?, ?, ?)'
      );
      handle.db.exec('BEGIN IMMEDIATE');
      try {
        for (let i = 0; i < stale.length; i++) {
          const qvec = quantizeUnitVecToInt8(vecs[i]);
          const buf = Buffer.from(qvec.buffer, qvec.byteOffset, qvec.byteLength);
          upsert.run(stale[i].file, stale[i].mtimeMs, stale[i].size, vecs[i].length, buf);
          byFile.set(stale[i].file, {
            mtimeMs: stale[i].mtimeMs,
            size: stale[i].size,
            dim: vecs[i].length,
            qvec
          });
        }
        handle.db.exec('COMMIT');
        handle.lastSyncAtMs = Date.now();
      } catch (err) {
        try { handle.db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
    }
  }

  const qVecList = await embedTextsStatic([String(query || '').slice(0, 1024)], { maxChars: 1024 });
  if (!qVecList || !qVecList[0]) return { applied: false, ranked: [] };
  const qVec = qVecList[0];
  const dim = qVec.length;

  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;

  const scored = [];
  for (const file of files) {
    const rec = byFile.get(file);
    if (!rec || rec.dim !== dim) continue;
    const dv = rec.qvec;
    let dot = 0;
    for (let d = 0; d < dim; d++) dot += qVec[d] * dv[d];
    const cos = dot / 127;
    if (cos > 0.08) {
      scored.push({
        file,
        score: cos,
        rawScore: cos,
        seen: Boolean(excludeSet && excludeSet.has(file))
      });
    }
  }
  scored.sort((a, b) => Number(a.seen) - Number(b.seen) || b.score - a.score || a.file.localeCompare(b.file));
  return {
    applied: true,
    model: STATIC_EMBED_MODEL_ID,
    ranked: scored.slice(0, opts.topK ?? 120)
  };
}

function sigmoid(x) {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

async function runCrossRerankerLogits(pipe, qBatch, docBatch) {
  const inputs = await pipe.tokenizer(qBatch, {
    text_pair: docBatch,
    padding: true,
    truncation: true,
    max_length: 768
  });
  if (pipe.model) {
    const output = await pipe.model(inputs);
    return {
      logitsData: output.logits.data,
      numLabels: output.logits.dims?.[1] || 1
    };
  }
  const seqLen = inputs.input_ids?.dims?.[1] || 1;
  const feeds = {};
  for (const name of (pipe.session.inputNames || ['input_ids', 'attention_mask'])) {
    feeds[name] = encodeTensorFeed(pipe.ort, inputs[name], qBatch.length, seqLen);
  }
  const outMap = await pipe.session.run(feeds);
  const firstOut = outMap[pipe.session.outputNames[0]];
  return {
    logitsData: firstOut.data,
    numLabels: firstOut.dims?.[1] || 1
  };
}

/**
 * Stage 4: 100% Local Offline Cross-Encoder Reranker (`jina-reranker-v2-base-multilingual`).
 * Scores condensed AST cards for the top-N candidates and fuses via unweighted Cormack RRF(k=60).
 */
export async function rerankCandidatesLocal(projectRoot, query, candidates, opts = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!isLocalModelsRuntimeEnabled(opts) || opts.rerank === false || list.length <= 1) {
    return { applied: false, candidates: list };
  }
  const pipe = await getCrossRerankerPipeline();
  if (!pipe) {
    return {
      applied: false,
      candidates: list,
      rerankFallbackReason: lastRerankerError ? `local_model_load_failed:${lastRerankerError}` : 'local_model_not_installed'
    };
  }

  const topN = Math.min(list.length, Math.max(2, Number(opts.rerankTop) || Number(process.env.COCKPIT_RERANKER_TOP_N) || 20));
  const { slice, documents } = packRerankCandidates(projectRoot, list, query, {
    maxChars: opts.maxSnippetChars ?? 1600,
    topN,
    handle: opts.handle || null
  });
  const rest = list.slice(slice.length);
  const cleanQuery = String(query || '').slice(0, 1200);

  try {
    const rawItems = [];
    const batchSize = 8;
    for (let i = 0; i < documents.length; i += batchSize) {
      const docBatch = documents.slice(i, i + batchSize);
      const qBatch = new Array(docBatch.length).fill(cleanQuery);
      const { logitsData, numLabels } = await runCrossRerankerLogits(pipe, qBatch, docBatch);
      for (let b = 0; b < docBatch.length; b++) {
        const rawLogit = Number(logitsData[b * numLabels] || 0);
        rawItems.push({
          index: i + b,
          relevance_score: sigmoid(rawLogit)
        });
      }
    }

    const fused = fuseRerankScoresRrf(slice, rawItems);
    if (!fused) return { applied: false, candidates: list };
    return {
      applied: true,
      model: `${pipe.modelId} (${pipe.dtype}/${pipe.device})`,
      device: pipe.device,
      candidates: [...fused, ...rest]
    };
  } catch (err) {
    return {
      applied: false,
      candidates: list,
      rerankFallbackReason: `local_onnx_error:${err?.message || 'unknown'}`
    };
  }
}

/**
 * Runs an end-to-end offline ONNX inference smoke check across both installed models.
 * Verifies that `onnxruntime-node` + `@huggingface/transformers` + tokenizers + model weights execute cleanly.
 */
export async function verifyLocalModelsSmokeTest(customDir = null) {
  const status = checkLocalModelsStatus(customDir);
  if (!status.ready) {
    return { ok: false, error: 'models_not_downloaded', status };
  }
  try {
    const vecs = await embedTextsStatic(['缓存失效 cache invalidation', 'function evictExpiredCache() {}'], {
      modelsDir: status.modelsDir
    });
    if (!vecs || vecs.length !== 2 || !(vecs[0].length > 0)) {
      return { ok: false, error: `static_embed_failed:${lastStaticError || 'empty_vectors'}`, status };
    }
    const pipe = await getCrossRerankerPipeline(status.modelsDir);
    if (!pipe) {
      return { ok: false, error: `cross_reranker_failed:${lastRerankerError || 'pipeline_null'}`, status };
    }
    const { logitsData } = await runCrossRerankerLogits(
      pipe,
      ['cache invalidation', 'cache invalidation'],
      ['export function evictCacheEntry(key) {}', 'export function formatCurrencyLabel(n) {}']
    );
    if (!logitsData || logitsData.length < 2) {
      return { ok: false, error: 'cross_reranker_empty_logits', status };
    }
    return {
      ok: true,
      embedDim: vecs[0].length,
      rerankDevice: pipe.device,
      rerankDtype: pipe.dtype
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), status };
  }
}

async function probeMirrorHost(baseUrl, modelId, timeoutMs = 4500) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  const t0 = performance.now();
  try {
    const res = await fetch(`${cleanBase}/api/models/${modelId}`, {
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    const meta = await res.json();
    return { baseUrl: cleanBase, latencyMs: performance.now() - t0, siblings: meta?.siblings || [] };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function selectModelFilesToDownload(siblings, preferQuantized = true) {
  const names = new Set((siblings || []).map((s) => s?.rfilename).filter(Boolean));
  const files = [];
  for (const metaFile of [
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'sentencepiece.bpe.model',
    'vocab.txt',
    'vocab.json',
    'merges.txt',
    'added_tokens.json'
  ]) {
    if (names.has(metaFile)) files.push(metaFile);
  }
  const onnxOrder = preferQuantized
    ? [
        'onnx/model_quantized.onnx',
        'onnx/model_int8.onnx',
        'onnx/model_uint8.onnx',
        'onnx/model_q8.onnx',
        'onnx/model_fp16.onnx',
        'model_quantized.onnx',
        'model_int8.onnx',
        'onnx/model.onnx',
        'model.onnx'
      ]
    : ['onnx/model_quantized.onnx', 'onnx/model_int8.onnx', 'model.onnx', 'onnx/model.onnx'];

  const chosenOnnx = onnxOrder.find((f) => names.has(f)) || 'onnx/model.onnx';
  files.push(chosenOnnx);
  for (const dataCandidate of [`${chosenOnnx}_data`, `${chosenOnnx}.data`]) {
    if (names.has(dataCandidate)) files.push(dataCandidate);
  }
  return files;
}

function copyDirectoryRecursiveSync(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const ent of readdirSync(srcDir, { withFileTypes: true })) {
    const s = join(srcDir, ent.name);
    const d = join(dstDir, ent.name);
    if (ent.isDirectory()) copyDirectoryRecursiveSync(s, d);
    else if (ent.isFile()) writeFileSync(d, readFileSync(s));
  }
}

/**
 * Explicit setup-time model provisioner:
 *  - Supports `--model-dir <offline_bundle>` for 100% air-gapped import
 *  - Races domestic mirror (`https://hf-mirror.com`) and official HuggingFace (`https://huggingface.co`)
 *  - Performs an offline warm-up self-check after provisioning
 */
export async function provisionLocalModels({
  targetModelsDir = null,
  offlineSourceDir = null,
  preferredMirror = null
} = {}) {
  const modelsDir = resolveLocalModelsDir(targetModelsDir);
  mkdirSync(modelsDir, { recursive: true });

  if (offlineSourceDir) {
    const srcAbs = resolve(offlineSourceDir);
    if (!existsSync(srcAbs)) {
      return { ok: false, error: `离线模型源目录不存在：${srcAbs}` };
    }
    if (srcAbs !== modelsDir) {
      copyDirectoryRecursiveSync(srcAbs, modelsDir);
    }
    const afterImport = checkLocalModelsStatus(modelsDir);
    if (!afterImport.ready) {
      return {
        ok: false,
        error: `离线目录缺少必需的 ONNX 或分词器文件（需包含 ${STATIC_EMBED_MODEL_ID} 与 ${CROSS_RERANK_MODEL_ID}）。`,
        status: afterImport
      };
    }
    return { ok: true, source: `offline:${srcAbs}`, status: afterImport };
  }

  const current = checkLocalModelsStatus(modelsDir);
  const mirrors = [
    ...(preferredMirror ? [preferredMirror] : []),
    ...(process.env.COCKPIT_HF_MIRROR ? [process.env.COCKPIT_HF_MIRROR] : []),
    ...DEFAULT_HF_MIRRORS
  ].filter((v, i, a) => v && a.indexOf(v) === i);

  const specs = [
    { modelId: STATIC_EMBED_MODEL_ID, ready: current.staticEmbed.ready, preferQuantized: false },
    { modelId: CROSS_RERANK_MODEL_ID, ready: current.crossReranker.ready, preferQuantized: true }
  ];

  const downloadedFrom = [];
  for (const spec of specs) {
    if (spec.ready) continue;
    const probes = (await Promise.all(mirrors.map((m) => probeMirrorHost(m, spec.modelId)))).filter(Boolean);
    probes.sort((a, b) => a.latencyMs - b.latencyMs);
    const orderedEndpoints = probes.length > 0
      ? probes
      : mirrors.map((baseUrl) => ({ baseUrl: baseUrl.replace(/\/+$/, ''), siblings: [] }));

    let succeeded = false;
    let lastErr = '';
    for (const ep of orderedEndpoints) {
      try {
        const filesToFetch = ep.siblings.length > 0
          ? selectModelFilesToDownload(ep.siblings, spec.preferQuantized)
          : ['config.json', 'tokenizer.json', 'tokenizer_config.json', spec.preferQuantized ? 'onnx/model_quantized.onnx' : 'model.onnx'];
        const destModelDir = join(modelsDir, ...spec.modelId.split('/'));
        for (const relFile of filesToFetch) {
          const destAbs = join(destModelDir, relFile);
          if (existsSync(destAbs) && statSync(destAbs).size > 0) continue;
          mkdirSync(dirname(destAbs), { recursive: true });
          const fileUrl = `${ep.baseUrl}/${spec.modelId}/resolve/main/${relFile}`;
          const resp = await fetch(fileUrl, { redirect: 'follow' });
          if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${fileUrl}`);
          const tmpAbs = `${destAbs}.${process.pid}.tmp`;
          writeFileSync(tmpAbs, Buffer.from(await resp.arrayBuffer()));
          renameSync(tmpAbs, destAbs);
        }
        downloadedFrom.push({ modelId: spec.modelId, mirror: ep.baseUrl });
        succeeded = true;
        break;
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }
    if (!succeeded) {
      return {
        ok: false,
        error: `下载模型 ${spec.modelId} 失败（已尝试镜像 ${mirrors.join(', ')}）：${lastErr}`,
        status: checkLocalModelsStatus(modelsDir)
      };
    }
  }

  staticSessionPromise = null;
  rerankerSessionPromise = null;
  const finalStatus = checkLocalModelsStatus(modelsDir);
  const smoke = finalStatus.ready ? await verifyLocalModelsSmokeTest(modelsDir) : { ok: false, error: 'not_ready' };
  return {
    ok: Boolean(finalStatus.ready && smoke.ok),
    source: downloadedFrom.length > 0 ? downloadedFrom.map((d) => `${d.modelId}@${d.mirror}`).join(', ') : 'cached',
    hardware: resolveOptimalExecutionDevice(),
    smokeTest: smoke,
    ...(smoke.ok ? {} : { error: `ONNX 离线推理自检未通过：${smoke.error}` }),
    status: finalStatus
  };
}

export function clearLocalVecCacheDir() {
  closeAllVecHandles();
  const baseDir = process.env.COCKPIT_VEC_CACHE_DIR
    || join(tmpdir(), `zoom-cockpit-vec-${CK_CACHE_SCHEMA}-${VEC_ENGINE_VERSION}`);
  try { rmSync(baseDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
