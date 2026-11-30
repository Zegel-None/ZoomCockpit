// CBM 文件级加权图谱与入度阻尼个性化 PageRank 排序内核（L1 无头内核，<= 350 行）
import { applyExportTruthToSymbols, isPhantomHubTarget, readExportTruth } from './cbm-export-truth.mjs';
import { buildCallEdgeTrustContext, classifyCallEdge } from './cbm-edge-trust.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import { estimateTokens, getSeedMatchedTerms, getSeedMeta, isRankSourceFile, scoreSeeds } from './cbm-rank-terms.mjs';
import { buildSourceTestEdges } from './repomap-lite.mjs';

export { estimateTokens, scoreSeeds };

const RANK_GRAPH_CACHE = new Map();
const RANK_GRAPH_CACHE_MAX = 8;
const SOURCE_DEPENDENCY_EDGES = new Set(['IMPORTS', 'CALLS', 'USAGE']);

const RANK_EDGE_WEIGHTS = {
  IMPORTS: 1.0,
  CALLS: 0.8,
  USAGE: 0.5,
  FILE_CHANGES_WITH: 0.6,
  SIMILAR_TO: 0.3,
  SEMANTICALLY_RELATED: 0.3
};

function recordEdge(rawOut, viaSources, u, v, w, type, ownDirection) {
  rawOut[u].set(v, (rawOut[u].get(v) || 0) + w);
  let targetSources = viaSources.get(v);
  if (!targetSources) {
    targetSources = new Map();
    viaSources.set(v, targetSources);
  }
  let info = targetSources.get(u);
  if (!info || w > info.weight) {
    info = { fromIdx: u, type, weight: w, forward: info?.forward };
    targetSources.set(u, info);
  }
  if (ownDirection && SOURCE_DEPENDENCY_EDGES.has(type) && (!info.forward || w > info.forward.weight)) {
    info.forward = { type, weight: w };
  }
}

function buildNormalizedAdjacency(rawOut, inDeg = null) {
  return rawOut.map((row) => {
    const outRow = new Map();
    let total = 0;
    for (const [v, sum] of row) {
      const damp = inDeg && inDeg[v] > 1 ? (inDeg[v] ** 0.35) : 1;
      const w = Math.log1p(sum) / damp;
      if (w > 0) {
        outRow.set(v, w);
        total += w;
      }
    }
    if (total > 0) {
      for (const [v, w] of outRow) outRow.set(v, w / total);
    }
    return outRow;
  });
}

function collectEdgeWeight(root, row, trustCtx) {
  const base = RANK_EDGE_WEIGHTS[row.type];
  if (!base) return 0;
  const sf = String(row.sf || '').replace(/\\/g, '/');
  const tf = String(row.tf || '').replace(/\\/g, '/');
  if (row.type === 'CALLS') {
    if (isPhantomHubTarget(root, { label: row.tLabel, file: tf, symbol: row.tName })
      || classifyCallEdge(sf, tf, row.tName, trustCtx) === 'inferred') {
      return base * 0.2;
    }
  } else if (row.type === 'USAGE') {
    if (isPhantomHubTarget(root, { label: row.tLabel, file: tf, symbol: row.tName })) {
      return base * 0.2;
    }
  }
  return base;
}

function buildRankGraphFromHandle(h, { includeTests = false } = {}) {
  const fileRows = h.db.prepare(
    "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
  ).all(h.project);
  const files = fileRows.map((r) => String(r.file_path).replace(/\\/g, '/')).filter((f) => isRankSourceFile(f, { includeTests }));
  const idx = new Map(files.map((f, i) => [f, i]));
  const rawOut = files.map(() => new Map());
  const inDeg = new Float64Array(files.length);
  const viaSources = new Map();
  if (files.length === 0) return { files, idx, out: rawOut, viaSources };

  const edgeRows = h.db.prepare(
    "SELECT s.file_path AS sf, t.file_path AS tf, e.type AS type, t.label AS tLabel, t.name AS tName FROM edges e JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id WHERE e.project = ? AND s.project = ? AND t.project = ? AND s.file_path != '' AND t.file_path != '' AND s.file_path != t.file_path AND e.type IN ('IMPORTS', 'CALLS', 'USAGE', 'FILE_CHANGES_WITH', 'SIMILAR_TO', 'SEMANTICALLY_RELATED')"
  ).all(h.project, h.project, h.project);

  const trustCtx = buildCallEdgeTrustContext(h.root, { handle: h });
  for (const r of edgeRows) {
    const u = idx.get(String(r.sf || '').replace(/\\/g, '/'));
    const v = idx.get(String(r.tf || '').replace(/\\/g, '/'));
    if (u === undefined || v === undefined) continue;
    const w = collectEdgeWeight(h.root, r, trustCtx);
    if (w <= 0) continue;
    recordEdge(rawOut, viaSources, u, v, w, r.type, true);
    recordEdge(rawOut, viaSources, v, u, w * 0.5, r.type, false);
    inDeg[v] += 1;
    inDeg[u] += 0.5;
  }
  if (includeTests) {
    for (const e of buildSourceTestEdges(files)) {
      recordEdge(rawOut, viaSources, e.u, e.v, e.weight, e.type, true);
      recordEdge(rawOut, viaSources, e.v, e.u, e.weight, e.type, true);
      inDeg[e.v] += 0.5;
      inDeg[e.u] += 0.5;
    }
  }
  return { files, idx, out: buildNormalizedAdjacency(rawOut, inDeg), viaSources };
}

export function loadRankGraph(projectRoot, { handle, includeTests = false, timeoutMs } = {}) {
  const h = handle === undefined ? openCbmGraphHandle(projectRoot, timeoutMs !== undefined ? { timeoutMs } : {}) : handle;
  if (!h) return null;
  const cacheKey = `${h.root}|${h.fp}|${includeTests ? 't' : 'p'}`;
  const cached = RANK_GRAPH_CACHE.get(cacheKey);
  if (cached) return cached;

  const graph = buildRankGraphFromHandle(h, { includeTests });
  if (RANK_GRAPH_CACHE.size >= RANK_GRAPH_CACHE_MAX) {
    const oldest = RANK_GRAPH_CACHE.keys().next().value;
    if (oldest !== undefined) RANK_GRAPH_CACHE.delete(oldest);
  }
  RANK_GRAPH_CACHE.set(cacheKey, graph);
  return graph;
}

// Follow dependencies of an actual file without reintroducing unrelated global candidates.
export function listAnchorDependencies(graph, anchor) {
  const from = graph.idx.get(anchor);
  if (from === undefined) return null;
  const neighbors = [];
  for (const [target, weight] of graph.out[from]) {
    const edge = graph.viaSources.get(target)?.get(from)?.forward;
    if (!edge) continue;
    neighbors.push({ file: graph.files[target], weight, via: { from: anchor, type: edge.type } });
  }
  return neighbors;
}

export function listAnchorNeighborhood(graph, anchor, { direction = 'outgoing' } = {}) {
  if (direction === 'outgoing') return listAnchorDependencies(graph, anchor);
  const from = graph.idx.get(anchor);
  if (from === undefined) return null;
  const neighbors = [];
  for (const [target, weight] of graph.out[from]) {
    const meta = graph.viaSources.get(target)?.get(from);
    if (!meta) continue;
    const edge = meta.forward || meta.reverse;
    if (!edge) continue;
    const via = meta.forward
      ? { from: anchor, type: edge.type }
      : { to: anchor, type: edge.type, direction: 'incoming' };
    neighbors.push({ file: graph.files[target], weight, via });
  }
  return neighbors;
}

function populateSeedVec(s, idx, seeds) {
  if (seeds instanceof Float64Array || Array.isArray(seeds)) {
    const len = Math.min(s.length, seeds.length);
    for (let i = 0; i < len; i++) {
      if (Number.isFinite(seeds[i]) && seeds[i] > 0) s[i] = seeds[i];
    }
    return;
  }
  const entries = seeds instanceof Map ? seeds.entries() : Object.entries(seeds);
  for (const [file, val] of entries) {
    const norm = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
    const i = idx.get(norm);
    const num = Number(val);
    if (i !== undefined && Number.isFinite(num) && num > 0) s[i] += num;
  }
}

function buildSeedVector(graph, seeds) {
  const n = graph?.files?.length || 0;
  const s = new Float64Array(n);
  if (n === 0 || !seeds || typeof seeds !== 'object') return { vec: s, hasMass: false };
  populateSeedVec(s, graph.idx, seeds);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s[i];
  if (sum <= 0) return { vec: s, hasMass: false };
  for (let i = 0; i < n; i++) s[i] /= sum;
  return { vec: s, hasMass: true };
}

function buildRowSums(out, n) {
  const sums = new Float64Array(n);
  for (let u = 0; u < n; u++) {
    const row = out[u];
    if (!row || row.size === 0) continue;
    let total = 0;
    for (const w of row.values()) {
      if (w > 0) total += w;
    }
    sums[u] = total;
  }
  return sums;
}

function pprStep(out, r, s, rowSums, alpha) {
  const n = r.length;
  const next = new Float64Array(n);
  let dangling = 0;
  for (let u = 0; u < n; u++) {
    const ru = r[u];
    if (ru === 0) continue;
    if (rowSums[u] <= 0) {
      dangling += ru;
      continue;
    }
    const scale = ((1 - alpha) * ru) / rowSums[u];
    for (const [v, w] of out[u]) {
      if (w > 0) next[v] += scale * w;
    }
  }
  const teleport = alpha + (1 - alpha) * dangling;
  let l1 = 0;
  for (let i = 0; i < n; i++) {
    next[i] += teleport * s[i];
    l1 += Math.abs(next[i] - r[i]);
  }
  return { next, l1 };
}

export function personalizedPageRank(graph, seeds, { alpha = 0.15, iters = 40, tol = 1e-6 } = {}) {
  const n = graph?.files?.length || 0;
  if (n === 0) return new Float64Array(0);
  const { vec: s, hasMass } = buildSeedVector(graph, seeds);
  if (!hasMass) return s;

  const rowSums = buildRowSums(graph.out || [], n);
  let r = new Float64Array(s);
  for (let iter = 0; iter < iters; iter++) {
    const step = pprStep(graph.out || [], r, s, rowSums, alpha);
    r = step.next;
    if (step.l1 < tol) break;
  }
  return r;
}

// Protect strong direct BM25 anchors in Top 1..directSlots while preserving PPR graph neighbors behind them.
export function rankCandidatesTwoZone(graph, seeds, { alpha = 0.65, k = 15, directSlots } = {}) {
  const scores = personalizedPageRank(graph, seeds, { alpha });
  const normSeeds = normalizeSeedLookup(seeds);
  const all = [];
  for (let i = 0; i < (graph?.files?.length || 0); i++) {
    if (scores[i] > 0) {
      const file = graph.files[i];
      const sw = getSeedWeight(normSeeds, file, i);
      all.push({ file, score: scores[i], seedWeight: sw });
    }
  }
  // Preserve positive-weight seeds outside the production graph (e.g., matched test files when includeTests=true).
  if (normSeeds instanceof Map) {
    for (const [file, sw] of normSeeds.entries()) {
      if (sw > 0 && !graph?.idx?.has(file)) {
        all.push({ file, score: sw * alpha, seedWeight: sw });
      }
    }
  }
  if (all.length === 0) return { total: 0, topSlice: [] };

  const maxDirect = directSlots ?? Math.min(2, Math.max(1, Math.floor(k / 3)));
  const directPool = all
    .filter((x) => x.seedWeight > 0)
    .sort((a, b) => b.seedWeight - a.seedWeight || b.score - a.score || a.file.localeCompare(b.file));
  const topSeed = directPool[0]?.seedWeight || 0;
  const protectedDirect = directPool
    .filter((x, idx) => idx < maxDirect && (idx === 0 || x.seedWeight >= topSeed * 0.55));
  const protectedSet = new Set(protectedDirect.map((x) => x.file));

  const graphPool = all
    .filter((x) => !protectedSet.has(x.file))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  const topGraphScore = graphPool[0]?.score || 0;

  const merged = [
    ...protectedDirect.map((x, idx) => ({
      file: x.file,
      score: Math.max(x.score, topGraphScore + (protectedDirect.length - idx) * 1e-6),
      zone: 'direct'
    })),
    ...graphPool.map((x) => ({
      file: x.file,
      score: x.score,
      zone: x.seedWeight > 0 ? 'direct' : 'graph'
    }))
  ];
  return { total: merged.length, topSlice: merged.slice(0, k) };
}

function buildFocusedPprSeeds(lexicalList, symbolList) {
  const map = new Map();
  for (const item of lexicalList.slice(0, 20)) {
    if (item.score > 0) map.set(item.file, (map.get(item.file) || 0) + item.score);
  }
  for (const item of symbolList.slice(0, 10)) {
    if (item.score > 0) map.set(item.file, (map.get(item.file) || 0) + item.score * 0.65);
  }
  return map;
}

function hasExplicitSignalMatch(topFiles, signals) {
  if (!signals) return false;
  const targets = [...(signals.explicitPaths || []), ...(signals.stackFiles || [])];
  if (targets.length === 0) return false;
  for (const f of topFiles) {
    const low = f.toLowerCase();
    for (const p of targets) {
      if (low === p || low.endsWith(`/${p}`)) return true;
    }
  }
  return false;
}

function selectRrfTopSlice(scored, k, pureGraphCap) {
  const out = [];
  const deferredPureGraph = [];
  let pureGraphUsed = 0;
  for (const item of scored) {
    if (item.zone === 'graph') {
      if (pureGraphUsed < pureGraphCap) {
        out.push(item);
        pureGraphUsed++;
      } else {
        deferredPureGraph.push(item);
      }
    } else {
      out.push(item);
    }
    if (out.length >= k) break;
  }
  if (out.length < k && deferredPureGraph.length > 0) {
    for (const item of deferredPureGraph) {
      out.push(item);
      if (out.length >= k) break;
    }
  }
  return out.slice(0, k);
}

// 3-Way Reciprocal Rank Fusion (Lexical BM25 x Graph PPR x Exact Symbol/FTS) with confidence gating and pure-graph hub cap.
export function rankCandidatesRrf(graph, {
  seeds = null,
  lexicalRanked = null,
  symbolRanked = null,
  signals = null,
  intent = 'explore',
  alpha = 0.65,
  k = 15,
  rrfK = 30,
  excludeFiles = null,
  maxPureGraph = undefined
} = {}) {
  const seedMeta = seeds ? getSeedMeta(seeds) : null;
  const lexList = Array.isArray(lexicalRanked)
    ? lexicalRanked
    : (seedMeta?.ranked || (seeds instanceof Map
      ? [...seeds.entries()]
          .filter(([, score]) => score > 0)
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([file, score]) => ({ file, score, rawScore: seedMeta?.rawByFile?.get(file) ?? score }))
      : []));
  const symList = Array.isArray(symbolRanked) ? symbolRanked : [];
  if (lexList.length === 0 && symList.length === 0) return { total: 0, topSlice: [] };

  const lexicalRank = new Map();
  const lexicalRaw = new Map();
  for (let i = 0; i < lexList.length; i++) {
    lexicalRank.set(lexList[i].file, i + 1);
    lexicalRaw.set(lexList[i].file, lexList[i].rawScore ?? lexList[i].score ?? 0);
  }
  const symbolRank = new Map();
  const symbolRaw = new Map();
  for (let i = 0; i < symList.length; i++) {
    symbolRank.set(symList[i].file, i + 1);
    symbolRaw.set(symList[i].file, symList[i].rawScore ?? symList[i].score ?? 0);
  }

  const graphRank = new Map();
  const pprScores = new Map();
  if (graph && graph.files?.length > 0) {
    const pprSeeds = buildFocusedPprSeeds(lexList, symList);
    const vec = personalizedPageRank(graph, pprSeeds, { alpha });
    const gList = [];
    for (let i = 0; i < graph.files.length; i++) {
      if (vec[i] > 0) {
        gList.push({ file: graph.files[i], score: vec[i] });
        pprScores.set(graph.files[i], vec[i]);
      }
    }
    gList.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    for (let i = 0; i < gList.length; i++) graphRank.set(gList[i].file, i + 1);
  }

  const top1Raw = lexList[0]?.rawScore ?? lexList[0]?.score ?? 0;
  const top4Raw = lexList[3]?.rawScore ?? lexList[3]?.score ?? 0;
  const topSymRaw = symList[0]?.rawScore ?? symList[0]?.score ?? 0;
  const explicitHit = hasExplicitSignalMatch(lexList.slice(0, 2).map((x) => x.file), signals || seedMeta?.signals);
  const highConfidenceLexical = (intent !== 'impact' && intent !== 'test')
    && (explicitHit || (lexList.length >= 4 && top4Raw > 0 && top1Raw >= top4Raw * 1.85));

  const hasSym = symbolRank.size > 0;
  const hasGraph = graphRank.size > 0;
  let wLex = 0.50;
  let wGraph = 0.36;
  let wSym = 0.14;
  if (!hasGraph && !hasSym) {
    wLex = 1.0; wGraph = 0; wSym = 0;
  } else if (!hasGraph) {
    wLex = 0.72; wGraph = 0; wSym = 0.28;
  } else if (!hasSym) {
    wLex = highConfidenceLexical ? 0.66 : 0.54;
    wGraph = highConfidenceLexical ? 0.34 : 0.46;
    wSym = 0;
  } else if (highConfidenceLexical) {
    wLex = 0.58; wGraph = 0.28; wSym = 0.14;
  } else {
    wLex = 0.44; wGraph = 0.42; wSym = 0.14;
  }

  const excludeSet = excludeFiles
    ? new Set([...excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;
  const allFiles = new Set([...lexicalRank.keys(), ...graphRank.keys(), ...symbolRank.keys()]);
  const pureGraphPenaltyDelta = highConfidenceLexical ? 2 : 1;
  const lexFloor = top1Raw > 0 ? top1Raw * 0.25 : 0;
  const symFloor = topSymRaw > 0 ? topSymRaw * 0.25 : 0;
  const scored = [];
  for (const file of allFiles) {
    const rLex = lexicalRank.get(file);
    const rGraph = graphRank.get(file);
    const rSym = symbolRank.get(file);
    const isPureGraph = !rLex && !rSym && Boolean(rGraph);
    let score = 0;
    if (rLex) {
      const lRaw = lexicalRaw.get(file) || 0;
      const lexStrength = lexFloor > 0 ? Math.min(1, lRaw / lexFloor) : 1;
      score += (wLex * lexStrength) / (rrfK + rLex);
    }
    if (rGraph) score += wGraph / (rrfK + (isPureGraph ? rGraph + pureGraphPenaltyDelta : rGraph));
    if (rSym) {
      const sRaw = symbolRaw.get(file) || 0;
      const symStrength = symFloor > 0 ? Math.min(1, sRaw / symFloor) : 1;
      score += (wSym * symStrength) / (rrfK + rSym);
    }
    if (excludeSet && excludeSet.has(file)) score *= 0.15;
    if (score <= 0) continue;
    scored.push({
      file,
      score,
      zone: isPureGraph ? 'graph' : 'direct',
      ppr: pprScores.get(file) || 0
    });
  }
  scored.sort((a, b) => b.score - a.score || b.ppr - a.ppr || a.file.localeCompare(b.file));
  const pureGraphCap = maxPureGraph ?? Math.min(3, Math.max(2, Math.floor(k * 0.35)));
  const topSlice = selectRrfTopSlice(scored, k, pureGraphCap).map(({ file, score, zone }) => ({ file, score, zone }));
  return { total: scored.length, topSlice, highConfidenceLexical };
}

function normalizeSeedLookup(seeds) {
  if (!seeds || seeds instanceof Float64Array || Array.isArray(seeds) || typeof seeds !== 'object') return seeds;
  const normMap = new Map();
  const entries = seeds instanceof Map ? seeds.entries() : Object.entries(seeds);
  for (const [k, v] of entries) {
    const norm = String(k || '').replace(/\\/g, '/').replace(/^\.\//, '');
    const num = Number(v);
    if (norm && Number.isFinite(num) && num > 0) normMap.set(norm, (normMap.get(norm) || 0) + num);
  }
  return normMap;
}

function getSeedWeight(seeds, file, fileIdx) {
  if (!seeds) return 0;
  if (seeds instanceof Map) return Number(seeds.get(file) || 0);
  if (seeds instanceof Float64Array || Array.isArray(seeds)) {
    const w = Number(seeds[fileIdx]);
    return Number.isFinite(w) && w > 0 ? w : 0;
  }
  if (typeof seeds === 'object') return Number(seeds[file] || 0);
  return 0;
}

function collectExplainCandidates(graph, seeds, targetIdx) {
  const normSeeds = normalizeSeedLookup(seeds);
  const out = graph.out || [];
  const srcMap = graph.viaSources?.get(targetIdx);
  const list = [];
  if (srcMap) {
    for (const [u, info] of srcMap) {
      const from = graph.files[u];
      const sw = getSeedWeight(normSeeds, from, u);
      const score = (sw > 0 ? sw * 100 : 0) + (out[u]?.get(targetIdx) || 0);
      list.push({ from, type: info.type, score });
    }
    return list;
  }
  for (let u = 0; u < out.length; u++) {
    const transW = out[u]?.get(targetIdx) || 0;
    if (u === targetIdx || transW <= 0) continue;
    const from = graph.files[u];
    const sw = getSeedWeight(normSeeds, from, u);
    list.push({ from, type: 'EDGE', score: (sw > 0 ? sw * 100 : 0) + transW });
  }
  return list;
}

export function explainRank(graph, seeds, file) {
  const norm = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const seedTerms = getSeedMatchedTerms(seeds, norm);
  const targetIdx = graph?.idx?.get(norm);
  if (targetIdx === undefined) return { seedTerms, via: [] };
  const candidates = collectExplainCandidates(graph, seeds, targetIdx);
  candidates.sort((a, b) => b.score - a.score || a.from.localeCompare(b.from));
  return {
    seedTerms,
    via: candidates.slice(0, 3).map(({ from, type }) => ({ from, type }))
  };
}

function parseRankProps(raw) {
  if (!raw || raw === '{}') return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

export function queryCbmFileExports(projectRoot, relFile, { handle } = {}) {
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;
  const norm = String(relFile || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!h || !norm) return [];
  const rows = h.db.prepare(
    "SELECT name, label, start_line, end_line, properties FROM nodes WHERE project = ? AND file_path = ? AND label IN ('Function', 'Method', 'Class') ORDER BY start_line ASC, id ASC"
  ).all(h.project, norm);
  const rawSyms = rows.map((r) => {
    const p = parseRankProps(r.properties);
    return {
      name: r.name, label: r.label,
      startLine: Number(r.start_line || 0), endLine: Number(r.end_line || 0),
      isExported: Boolean(p.is_exported), signature: p.signature || ''
    };
  });
  return applyExportTruthToSymbols(rawSyms, readExportTruth(h.root, norm))
    .filter((s) => s.isExported && !s.nested)
    .map(({ name, label, signature, startLine, endLine }) => ({ name, label, signature, startLine, endLine }));
}
