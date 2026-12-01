// Symbol-level IDF*sqrt(tf) Personalized PageRank (LocAgent / RepoGraph MIT + Aider Apache-2.0) + Unweighted Cormack RRF(k=60)
import { applyExportTruthToSymbols, isPhantomHubTarget, readExportTruth } from './cbm-export-truth.mjs';
import { buildCallEdgeTrustContext, classifyCallEdge } from './cbm-edge-trust.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import {
  collectRankCandidateFiles,
  estimateTokens,
  getSeedMatchedTerms,
  getSeedMeta,
  isRankSourceFile,
  scoreSeeds,
  tokenizeRankQuery
} from './cbm-rank-terms.mjs';
import { buildSourceTestEdges } from './repomap-lite.mjs';
import { rankStructuredPathChannel } from './stacktrace-signals.mjs';
import { isSecondaryNonCoreFile, tokenizeDualText } from './body-bm25.mjs';
import { querySqliteFtsChunks } from './sqlite-fts-engine.mjs';
import { buildTsMonorepoEdges } from './ts-monorepo-resolver.mjs';
import { extractGitCochangeEdges } from './git-cochange.mjs';

export { estimateTokens, scoreSeeds };

const RANK_GRAPH_CACHE = new Map();
const RANK_GRAPH_CACHE_MAX = 16;
const SOURCE_DEPENDENCY_EDGES = new Set(['IMPORTS', 'CALLS', 'USAGE', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'DECORATES', 'FILE_CHANGES_WITH']);
const STRONG_STRUCTURAL_EDGES = new Set(['INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'FILE_CHANGES_WITH']);
const SYMBOL_EDGE_TYPES = new Set(['CALLS', 'USAGE', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'DECORATES']);
const STANDARD_PPR_ALPHA = 0.15; // Standard Brin & Page (1998) / Aider RepoMap damping d = 0.85
const CORMACK_RRF_K = 60;        // Standard Cormack et al. (SIGIR 2009) Reciprocal Rank Fusion constant

function parseJsonPropsSafe(raw) {
  if (!raw || raw === '{}') return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function recordEdge(rawOut, viaSources, u, v, w, type, ownDirection) {
  rawOut[u].set(v, (rawOut[u].get(v) || 0) + w);
  let targetSources = viaSources.get(v);
  if (!targetSources) {
    targetSources = new Map();
    viaSources.set(v, targetSources);
  }
  let info = targetSources.get(u);
  if (!info || w > info.weight) {
    info = { fromIdx: u, type, weight: w, forward: info?.forward, reverse: info?.reverse };
    targetSources.set(u, info);
  }
  if (ownDirection && SOURCE_DEPENDENCY_EDGES.has(type) && (!info.forward || w > info.forward.weight)) {
    info.forward = { type, weight: w };
  }
  if (!ownDirection && SOURCE_DEPENDENCY_EDGES.has(type) && (!info.reverse || w > info.reverse.weight)) {
    info.reverse = { type, weight: w };
  }
}

function buildNormalizedAdjacency(rawOut) {
  return rawOut.map((row) => {
    const outRow = new Map();
    let total = 0;
    for (const [v, sum] of row) {
      if (sum > 0) {
        outRow.set(v, sum);
        total += sum;
      }
    }
    if (total > 0) {
      for (const [v, w] of outRow) outRow.set(v, w / total);
    }
    return outRow;
  });
}

function buildCsrFromRowMaps(rowMaps) {
  const n = rowMaps.length;
  const rowPtr = new Int32Array(n + 1);
  const selfRetain = new Float64Array(n);
  let nnz = 0;
  for (let u = 0; u < n; u++) {
    let valid = 0;
    for (const w of rowMaps[u].values()) {
      if (w > 0) valid++;
    }
    nnz += valid;
    rowPtr[u + 1] = nnz;
  }
  const colIdx = new Int32Array(nnz);
  const val = new Float64Array(nnz);
  let pos = 0;
  for (let u = 0; u < n; u++) {
    let sum = 0;
    for (const w of rowMaps[u].values()) {
      if (w > 0) sum += w;
    }
    if (sum <= 0) continue;
    let moved = 0;
    for (const [v, w] of rowMaps[u].entries()) {
      if (!(w > 0)) continue;
      // Parameter-free inverse target degree damping: prevents leaf modules from dumping 100% of walk mass into high-degree hubs
      const targetDeg = Math.max(1, rowMaps[v]?.size || 1);
      const trans = (w / sum) / targetDeg;
      colIdx[pos] = v;
      val[pos] = trans;
      moved += trans;
      pos++;
    }
    selfRetain[u] = Math.max(0, 1 - moved);
  }
  return { n, rowPtr, colIdx, val, selfRetain };
}

function buildRankGraphFromHandle(h, { includeTests = false } = {}) {
  const files = collectRankCandidateFiles(h.root, h, { includeTests });
  const totalFiles = files.length;
  const idx = new Map(files.map((f, i) => [f, i]));
  const rawOut = files.map(() => new Map());
  const viaSources = new Map();
  if (totalFiles === 0) return { files, idx, out: rawOut, viaSources, symGraph: null };

  // 1. Load AST symbol nodes across all supported paradigms for LocAgent/RepoGraph symbol-level PPR
  const symRows = h.db.prepare(
    "SELECT id, file_path, name, label, qualified_name, start_line, end_line FROM nodes WHERE project = ? AND label IN ('Function', 'Method', 'Class', 'Struct', 'Interface', 'Type', 'Trait', 'Enum', 'Module', 'Route', 'Macro') AND file_path != '' ORDER BY file_path ASC, start_line ASC, id ASC"
  ).all(h.project);

  const symNodes = [];
  const nodeIdToSymIdx = new Map();
  const fileSymbols = files.map(() => []);
  const defCountByLowerName = new Map();

  for (const r of symRows) {
    const normFile = String(r.file_path || '').replace(/\\/g, '/');
    const fileIdx = idx.get(normFile);
    if (fileIdx === undefined) continue;
    const symIdx = symNodes.length;
    const name = String(r.name || '');
    const low = name.toLowerCase();
    symNodes.push({
      id: Number(r.id),
      fileIdx,
      file: normFile,
      name,
      lowerName: low,
      label: String(r.label || 'Function'),
      qn: String(r.qualified_name || name),
      startLine: Number(r.start_line || 0),
      endLine: Number(r.end_line || 0)
    });
    nodeIdToSymIdx.set(Number(r.id), symIdx);
    fileSymbols[fileIdx].push(symIdx);
    if (low) defCountByLowerName.set(low, (defCountByLowerName.get(low) || 0) + 1);
  }

  // Heterogeneous node space: [0 .. F-1] = File nodes, [F .. F+S-1] = Symbol nodes
  const totalNodes = totalFiles + symNodes.length;
  const hetRows = Array.from({ length: totalNodes }, () => new Map());
  const addHetEdge = (u, v, w) => {
    if (u === v || !(w > 0)) return;
    hetRows[u].set(v, (hetRows[u].get(v) || 0) + w);
    hetRows[v].set(u, (hetRows[v].get(u) || 0) + w);
  };

  // 2. Query CBM cross-file AND intra-file symbol, inheritance, & co-change edges
  const edgeRows = h.db.prepare(
    "SELECT e.source_id AS sid, e.target_id AS tid, s.file_path AS sf, t.file_path AS tf, e.type AS type, t.label AS tLabel, t.name AS tName, e.properties AS props FROM edges e JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id WHERE e.project = ? AND s.project = ? AND t.project = ? AND s.file_path != '' AND t.file_path != '' AND e.type IN ('IMPORTS', 'CALLS', 'USAGE', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'DECORATES', 'FILE_CHANGES_WITH')"
  ).all(h.project, h.project, h.project);

  // Compute source-file document frequencies (df) for Aider IDF(target) = ln(1 + F / (df + 1))
  const symCallerFiles = new Map();
  const fileCallerFiles = new Map();
  for (const r of edgeRows) {
    const sf = String(r.sf || '').replace(/\\/g, '/');
    const tf = String(r.tf || '').replace(/\\/g, '/');
    const uFile = idx.get(sf);
    const vFile = idx.get(tf);
    if (uFile === undefined || vFile === undefined) continue;
    if (SYMBOL_EDGE_TYPES.has(r.type)) {
      const tid = Number(r.tid);
      let s = symCallerFiles.get(tid);
      if (!s) { s = new Set(); symCallerFiles.set(tid, s); }
      s.add(uFile);
    } else if (uFile !== vFile) {
      let s = fileCallerFiles.get(vFile);
      if (!s) { s = new Set(); fileCallerFiles.set(vFile, s); }
      s.add(uFile);
    }
  }

  // Group multiplicity (tf) per directed node pair
  const trustCtx = buildCallEdgeTrustContext(h.root, { handle: h });
  const pairMultiplicity = new Map();

  for (const r of edgeRows) {
    const sf = String(r.sf || '').replace(/\\/g, '/');
    const tf = String(r.tf || '').replace(/\\/g, '/');
    const uFile = idx.get(sf);
    const vFile = idx.get(tf);
    if (uFile === undefined || vFile === undefined) continue;

    if (SYMBOL_EDGE_TYPES.has(r.type)) {
      const uSym = nodeIdToSymIdx.get(Number(r.sid));
      const vSym = nodeIdToSymIdx.get(Number(r.tid));
      // Intra-file edges only connect distinct AST symbols inside hetRows (e.g. bulk_create -> _batched_insert)
      if (uFile === vFile && (uSym === undefined || vSym === undefined || uSym === vSym)) continue;
      if (uFile !== vFile && isPhantomHubTarget(h.root, { label: r.tLabel, file: tf, symbol: r.tName })) continue;
      const isInferred = uFile !== vFile && r.type === 'CALLS' && classifyCallEdge(sf, tf, r.tName, trustCtx) === 'inferred';
      const homonymDiv = isInferred ? Math.max(2, defCountByLowerName.get(String(r.tName || '').toLowerCase()) || 2) : 1;
      const uNode = uSym !== undefined ? totalFiles + uSym : uFile;
      const vNode = vSym !== undefined ? totalFiles + vSym : vFile;
      const df = symCallerFiles.get(Number(r.tid))?.size || 1;
      const key = `${uNode}:${vNode}:${r.type}`;
      const prev = pairMultiplicity.get(key);
      if (!prev) {
        pairMultiplicity.set(key, { uFile, vFile, uNode, vNode, type: r.type, df, count: 1, homonymDiv, coWeight: 1 });
      } else {
        prev.count++;
      }
    } else if (r.type === 'IMPORTS' && uFile !== vFile) {
      const df = fileCallerFiles.get(vFile)?.size || 1;
      const key = `${uFile}:${vFile}:IMPORTS`;
      const prev = pairMultiplicity.get(key);
      if (!prev) {
        pairMultiplicity.set(key, { uFile, vFile, uNode: uFile, vNode: vFile, type: 'IMPORTS', df, count: 1, homonymDiv: 1, coWeight: 1 });
      } else {
        prev.count++;
      }
    } else if (r.type === 'FILE_CHANGES_WITH' && uFile !== vFile) {
      const props = parseJsonPropsSafe(r.props);
      const coWeight = Number(props.jaccard || props.weight || props.coupling || 1);
      if (!(coWeight > 0)) continue;
      const df = fileCallerFiles.get(vFile)?.size || 1;
      const key = `${uFile}:${vFile}:FILE_CHANGES_WITH`;
      if (!pairMultiplicity.has(key)) {
        pairMultiplicity.set(key, { uFile, vFile, uNode: uFile, vNode: vFile, type: 'FILE_CHANGES_WITH', df, count: 1, homonymDiv: 1, coWeight });
      }
    }
  }

  // 2B. Supplement TypeScript/JavaScript monorepo tsconfig aliases, workspace packages, and 2-hop barrel re-exports
  let pureBarrelTargets = null;
  if (h.root) {
    const monoEdges = buildTsMonorepoEdges(h.root, files, idx);
    pureBarrelTargets = monoEdges.pureBarrelTargets || null;
    if (monoEdges.length > 0) {
      const monoInDeg = new Map();
      for (const me of monoEdges) monoInDeg.set(me.v, (monoInDeg.get(me.v) || 0) + 1);
      for (const me of monoEdges) {
        const key = `${me.u}:${me.v}:IMPORTS`;
        const prev = pairMultiplicity.get(key);
        if (!prev) {
          const df = (fileCallerFiles.get(me.v)?.size || 0) + (monoInDeg.get(me.v) || 1);
          pairMultiplicity.set(key, {
            uFile: me.u, vFile: me.v, uNode: me.u, vNode: me.v,
            type: 'IMPORTS', df, count: me.count, homonymDiv: 1, coWeight: 1
          });
        } else {
          prev.count += me.count;
        }
      }
    }

    // 2C. Supplement Git evolutionary co-change edges (Locus / AmaLgam / repo2graph) when `.git` history is present
    const gitEdges = extractGitCochangeEdges(h.root, files, idx);
    if (gitEdges.length > 0) {
      const coDeg = new Map();
      for (const ge of gitEdges) {
        coDeg.set(ge.u, (coDeg.get(ge.u) || 0) + 1);
        coDeg.set(ge.v, (coDeg.get(ge.v) || 0) + 1);
      }
      for (const ge of gitEdges) {
        const key = `${ge.u}:${ge.v}:FILE_CHANGES_WITH`;
        if (!pairMultiplicity.has(key)) {
          const df = Math.max(1, coDeg.get(ge.v) || 1);
          pairMultiplicity.set(key, {
            uFile: ge.u, vFile: ge.v, uNode: ge.u, vNode: ge.v,
            type: 'FILE_CHANGES_WITH', df, count: ge.coCount, homonymDiv: 1, coWeight: ge.ochiai
          });
        }
      }
    }
  }

  for (const item of pairMultiplicity.values()) {
    // Aider RepoMap formula: IDF(target) * sqrt(tf)
    const idf = Math.log(1 + totalFiles / (item.df + 1));
    const w = (idf * Math.sqrt(item.count) * item.coWeight) / item.homonymDiv;
    if (!(w > 0)) continue;
    addHetEdge(item.uNode, item.vNode, w);
    if (item.uFile !== item.vFile) {
      recordEdge(rawOut, viaSources, item.uFile, item.vFile, w, item.type, true);
      recordEdge(rawOut, viaSources, item.vFile, item.uFile, w, item.type, false);
    }
  }

  if (includeTests) {
    for (const e of buildSourceTestEdges(files)) {
      addHetEdge(e.u, e.v, e.weight);
      recordEdge(rawOut, viaSources, e.u, e.v, e.weight, e.type, true);
      recordEdge(rawOut, viaSources, e.v, e.u, e.weight, e.type, true);
    }
  }

  // Connect each File node to its defined AST Symbol nodes with normalized 1/|syms(f)| share (LocAgent CONTAINS edges)
  for (let fi = 0; fi < totalFiles; fi++) {
    const syms = fileSymbols[fi];
    if (syms.length === 0) continue;
    const containW = 1 / syms.length;
    for (const symIdx of syms) {
      addHetEdge(fi, totalFiles + symIdx, containW);
    }
  }

  const csr = buildCsrFromRowMaps(hetRows);
  return {
    files,
    idx,
    out: buildNormalizedAdjacency(rawOut),
    viaSources,
    pureBarrelTargets,
    symGraph: {
      totalFiles,
      symNodes,
      fileSymbols,
      csr
    }
  };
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

export function personalizedPageRank(graph, seeds, { alpha = STANDARD_PPR_ALPHA, iters = 40, tol = 1e-6 } = {}) {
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

function runCsrSymbolPpr(symGraph, fileSeedWeights, functionsByFile, signals, { alpha = STANDARD_PPR_ALPHA, iters = 32, tol = 1e-6 } = {}) {
  const { totalFiles, symNodes, fileSymbols, csr } = symGraph;
  const s = new Float64Array(csr.n);
  const stackSyms = new Set(signals?.stackSymbols || []);
  const stackLineByFile = new Map();
  for (const frame of signals?.stackFrames || []) {
    if (frame.line > 0 && !stackLineByFile.has(frame.lowerFile)) {
      stackLineByFile.set(frame.lowerFile, frame.line);
    }
  }

  for (const [file, fileW] of fileSeedWeights.entries()) {
    if (!(fileW > 0)) continue;
    let fileIdx = -1;
    // Fast lookup via first symbol or linear fallback not needed if passed via caller
    const ftsChunks = functionsByFile?.get(file);
    fileIdx = symGraph.fileIdxCache?.get(file) ?? -1;
    if (fileIdx < 0) continue;

    const symsInFile = fileSymbols[fileIdx] || [];
    if (symsInFile.length === 0) {
      s[fileIdx] += fileW;
      continue;
    }

    // Match symbol nodes to query FTS5 chunks or stack frame lines/method names
    const chunkScoreByKey = new Map();
    if (ftsChunks && ftsChunks.length > 0) {
      for (const ch of ftsChunks) {
        chunkScoreByKey.set(`${ch.name}:${ch.startLine}`, ch.score);
        if (!chunkScoreByKey.has(ch.name)) chunkScoreByKey.set(ch.name, ch.score);
      }
    }
    const targetStackLine = stackLineByFile.get(file.toLowerCase()) || 0;
    const matchedSyms = [];
    let matchedSum = 0;
    for (const symIdx of symsInFile) {
      const node = symNodes[symIdx];
      let w = chunkScoreByKey.get(`${node.name}:${node.startLine}`) || chunkScoreByKey.get(node.name) || 0;
      if (targetStackLine > 0 && node.startLine <= targetStackLine && node.endLine >= targetStackLine) {
        w += 1;
      }
      if (stackSyms.has(node.lowerName)) {
        w += 1;
      }
      if (w > 0) {
        matchedSyms.push({ symIdx, w });
        matchedSum += w;
      }
    }

    if (matchedSyms.length > 0 && matchedSum > 0) {
      const symShare = fileW / 2;
      s[fileIdx] += fileW - symShare;
      for (const m of matchedSyms) {
        s[totalFiles + m.symIdx] += symShare * (m.w / matchedSum);
      }
    } else {
      const symShare = fileW / 2;
      s[fileIdx] += fileW - symShare;
      const perSym = symShare / symsInFile.length;
      for (const symIdx of symsInFile) {
        s[totalFiles + symIdx] += perSym;
      }
    }
  }

  let totalSeed = 0;
  for (let i = 0; i < csr.n; i++) totalSeed += s[i];
  if (!(totalSeed > 0)) return { fileMaxScores: new Float64Array(totalFiles), pprSymbolsByFile: new Map() };
  for (let i = 0; i < csr.n; i++) s[i] /= totalSeed;

  const { rowPtr, colIdx, val, n } = csr;
  const selfRetain = csr.selfRetain || null;
  let r = new Float64Array(s);
  for (let iter = 0; iter < iters; iter++) {
    const next = new Float64Array(n);
    let dangling = 0;
    for (let u = 0; u < n; u++) {
      const ru = r[u];
      if (ru === 0) continue;
      const start = rowPtr[u];
      const end = rowPtr[u + 1];
      if (start === end) {
        dangling += ru;
        continue;
      }
      const scale = (1 - alpha) * ru;
      for (let e = start; e < end; e++) {
        next[colIdx[e]] += scale * val[e];
      }
      if (selfRetain && selfRetain[u] > 0) {
        next[u] += scale * selfRetain[u];
      }
    }
    const teleport = alpha + (1 - alpha) * dangling;
    let l1 = 0;
    for (let i = 0; i < n; i++) {
      next[i] += teleport * s[i];
      l1 += Math.abs(next[i] - r[i]);
    }
    r = next;
    if (l1 < tol) break;
  }

  // Max-Node Aggregation per file (eliminates giant utility file summation bias!)
  const fileMaxScores = new Float64Array(totalFiles);
  const pprSymbolsByFile = new Map();
  for (let fi = 0; fi < totalFiles; fi++) {
    let maxS = r[fi];
    const syms = fileSymbols[fi];
    if (syms.length > 0) {
      const rankedSyms = [];
      for (const symIdx of syms) {
        const sv = r[totalFiles + symIdx];
        if (sv > maxS) maxS = sv;
        if (sv > 0) {
          const node = symNodes[symIdx];
          rankedSyms.push({
            name: node.name,
            label: node.label,
            qn: node.qn,
            startLine: node.startLine,
            endLine: node.endLine,
            ppr: sv
          });
        }
      }
      if (rankedSyms.length > 0) {
        rankedSyms.sort((a, b) => b.ppr - a.ppr || a.startLine - b.startLine);
        pprSymbolsByFile.set(symNodes[syms[0]].file, rankedSyms);
      }
    }
    fileMaxScores[fi] = maxS;
  }

  return { fileMaxScores, pprSymbolsByFile };
}

// Legacy Two-Zone helper retained for direct caller & backward-compatible unit tests
export function rankCandidatesTwoZone(graph, seeds, { alpha = STANDARD_PPR_ALPHA, k = 15, directSlots } = {}) {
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
  const protectedDirect = directPool.slice(0, maxDirect);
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

function buildUniformOrProportionalPprSeeds(lexList, symList, structList, semList = []) {
  const map = new Map();
  // Seed PPR proportional to unseen lexical BM25 scores
  for (const item of lexList) {
    if (item.seen) continue;
    const w = Number(item.rawScore ?? item.score ?? 0);
    if (w > 0) map.set(item.file, (map.get(item.file) || 0) + w);
  }
  // If lexical channel was empty, seed from symbol channel
  if (map.size === 0) {
    for (const item of symList) {
      if (item.seen) continue;
      const w = Number(item.rawScore ?? item.score ?? 0);
      if (w > 0) map.set(item.file, (map.get(item.file) || 0) + w);
    }
  }
  // Cross-lingual / pure-semantic fallback (e.g. Chinese NL query against English codebase)
  if (map.size < 3 && semList.length > 0) {
    let curMax = 0;
    for (const v of map.values()) if (v > curMax) curMax = v;
    const scale = curMax > 0 ? curMax * 0.5 : 1;
    for (const item of semList.slice(0, 12)) {
      if (item.seen) continue;
      const w = Number(item.rawScore ?? item.score ?? 0);
      if (w > 0) map.set(item.file, (map.get(item.file) || 0) + w * scale);
    }
  }
  // Aider RepoMap uniform personalization boost on explicitly mentioned / stack-frame files
  if (structList.length > 0) {
    let curMax = 0;
    for (const v of map.values()) if (v > curMax) curMax = v;
    const mentionMass = curMax > 0 ? curMax : 1;
    for (const item of structList) {
      map.set(item.file, (map.get(item.file) || 0) + mentionMass / item.rank);
    }
  }
  // Fallback if all matched files were seen
  if (map.size === 0) {
    for (const item of [...lexList, ...semList]) {
      const w = Number(item.score ?? 0);
      if (w > 0 && !map.has(item.file)) map.set(item.file, w);
    }
  }
  return map;
}

function buildCoupledCompanionRanks(graph, anchorFiles, excludeSet, effectiveSignals, opts) {
  const rankMap = new Map();
  if (!graph || !graph.files || graph.files.length < 10 || anchorFiles.length === 0) return rankMap;
  const anchorSet = new Set(anchorFiles);
  const candidates = new Map();

  for (let ai = 0; ai < anchorFiles.length; ai++) {
    const anchor = anchorFiles[ai];
    const u = graph.idx.get(anchor);
    if (u === undefined) continue;
    const row = graph.out[u];
    if (!row || row.size === 0) continue;
    const anchorPrior = 1 / (ai + 1);

    for (const [v, transW] of row.entries()) {
      const targetFile = graph.files[v];
      if (!targetFile || anchorSet.has(targetFile)) continue;
      if (excludeSet && excludeSet.has(targetFile)) continue;
      if (isSecondaryNonCoreFile(targetFile, effectiveSignals, opts)) continue;

      const meta = graph.viaSources?.get(v)?.get(u);
      const isStrongEdge = Boolean(meta && STRONG_STRUCTURAL_EDGES.has(meta.type));
      const isBidirectional = Boolean(meta?.forward && meta?.reverse);
      if (!isStrongEdge && !isBidirectional && transW < 0.18) continue;

      const coupling = transW * anchorPrior * (isStrongEdge ? 2.0 : 1.0) * (isBidirectional ? 1.5 : 1.0);
      const prev = candidates.get(targetFile);
      if (!prev || coupling > prev.coupling) {
        candidates.set(targetFile, { coupling, parentAnchor: anchor });
      }
    }
  }

  const ordered = [...candidates.entries()]
    .sort((a, b) => b[1].coupling - a[1].coupling || a[0].localeCompare(b[0]))
    .slice(0, 6);
  for (let i = 0; i < ordered.length; i++) {
    rankMap.set(ordered[i][0], { rank: i + 1, parentAnchor: ordered[i][1].parentAnchor });
  }
  return rankMap;
}

/**
 * Submodular xQuAD-inspired same-basename clone anti-crowding:
 * Prevents >2 identical-basename boilerplate clones (e.g. 10x `apps.py`, `index.ts`, `0001_initial.py`)
 * from monopolizing Top-10 when they carry no novel matched query terms.
 */
function applyBasenameCloneDiversity(sortedList, seeds) {
  if (sortedList.length < 8) return sortedList;
  const primary = [];
  const crowded = [];
  const baseCounts = new Map();
  const coveredTerms = new Set();

  for (const item of sortedList) {
    const slash = item.file.lastIndexOf('/');
    const base = (slash >= 0 ? item.file.slice(slash + 1) : item.file).toLowerCase();
    const count = baseCounts.get(base) || 0;
    const itemTerms = seeds ? getSeedMatchedTerms(seeds, item.file) : [];
    let addsNovelTerm = false;
    for (const t of itemTerms) {
      if (!coveredTerms.has(t)) {
        addsNovelTerm = true;
        break;
      }
    }

    if (count < 2 || (count < 3 && addsNovelTerm)) {
      primary.push(item);
      baseCounts.set(base, count + 1);
      for (const t of itemTerms) coveredTerms.add(t);
    } else {
      crowded.push(item);
    }
  }

  if (crowded.length === 0 || primary.length === 0) return sortedList;
  const minPrimary = primary[primary.length - 1].score;
  const maxCrowded = crowded[0].score || 1;
  const scale = maxCrowded >= minPrimary ? (minPrimary / (maxCrowded * 1.25)) : 1;
  for (const c of crowded) c.score *= scale;
  return [...primary, ...crowded];
}

function applyOptionalPureGraphCap(scored, k, maxPureGraph) {
  if (maxPureGraph === undefined || maxPureGraph === null || !Number.isFinite(maxPureGraph)) {
    return scored.slice(0, k);
  }
  const out = [];
  const deferred = [];
  let used = 0;
  for (const item of scored) {
    if (item.zone === 'graph') {
      if (used < maxPureGraph) {
        out.push(item);
        used++;
      } else {
        deferred.push(item);
      }
    } else {
      out.push(item);
    }
    if (out.length >= k) break;
  }
  if (out.length < k && deferred.length > 0) {
    for (const item of deferred) {
      out.push(item);
      if (out.length >= k) break;
    }
  }
  return out.slice(0, k);
}

/**
 * Standard Unweighted Cormack et al. (SIGIR 2009) Reciprocal Rank Fusion:
 *   RRF(d) = sum_{m in activeChannels(d)} 1 / (60 + rank_m(d))
 * Combined with Symbol-Level Max-Aggregated IDF-PPR (alpha = 0.15), optional offline Static Multilingual
 * Semantic channel, 1-hop Companion Coupling, xQuAD clone anti-crowding, and SERBench Set-Complement `excludeFiles`.
 */
export function rankCandidatesRrf(graph, {
  seeds = null,
  lexicalRanked = null,
  symbolRanked = null,
  semanticRanked = null,
  commitRanked = null,
  signals = null,
  intent = 'explore',
  alpha = STANDARD_PPR_ALPHA,
  k = 15,
  rrfK = CORMACK_RRF_K,
  excludeFiles = null,
  includeAux = false,
  maxPureGraph = undefined
} = {}) {
  const seedMeta = seeds ? getSeedMeta(seeds) : null;
  const effectiveSignals = signals || seedMeta?.signals || null;
  const functionsByFile = seedMeta?.functionsByFile || null;

  const lexList = Array.isArray(lexicalRanked)
    ? lexicalRanked
    : (seedMeta?.ranked || (seeds instanceof Map
      ? [...seeds.entries()]
          .filter(([, score]) => score > 0)
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([file, score]) => ({ file, score, rawScore: seedMeta?.rawByFile?.get(file) ?? score }))
      : []));
  const symList = Array.isArray(symbolRanked) ? symbolRanked : [];
  const semList = Array.isArray(semanticRanked) ? semanticRanked : [];
  const commitList = Array.isArray(commitRanked) ? commitRanked : [];

  const candidatePoolFiles = graph?.files?.length
    ? graph.files
    : [...new Set([
        ...lexList.map((x) => x.file),
        ...symList.map((x) => x.file),
        ...semList.map((x) => x.file),
        ...commitList.map((x) => x.file)
      ])];
  const structList = effectiveSignals
    ? rankStructuredPathChannel(candidatePoolFiles, effectiveSignals, { intent })
    : [];

  if (lexList.length === 0 && symList.length === 0 && semList.length === 0 && commitList.length === 0 && structList.length === 0) {
    return { total: 0, topSlice: [], pprSymbolsByFile: new Map() };
  }

  const excludeSet = excludeFiles
    ? new Set([...excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;

  // Rank each channel among unseen items first, followed by seen items
  const buildChannelRankMap = (list) => {
    const map = new Map();
    const ordered = excludeSet
      ? [...list.filter((x) => !excludeSet.has(x.file)), ...list.filter((x) => excludeSet.has(x.file))]
      : list;
    for (let i = 0; i < ordered.length; i++) {
      if (!map.has(ordered[i].file)) map.set(ordered[i].file, i + 1);
    }
    return map;
  };

  const lexicalRank = buildChannelRankMap(lexList);
  const symbolRank = buildChannelRankMap(symList);
  const semanticRank = buildChannelRankMap(semList);
  const commitRank = buildChannelRankMap(commitList);
  const structuredRank = buildChannelRankMap(structList);

  const graphRank = new Map();
  const pprScores = new Map();
  let pprSymbolsByFile = new Map();

  if (graph && graph.files?.length > 0) {
    const pprSeeds = buildUniformOrProportionalPprSeeds(lexList, symList, structList, semList);
    let vec;
    if (graph.symGraph) {
      if (!graph.symGraph.fileIdxCache) graph.symGraph.fileIdxCache = graph.idx;
      const symRes = runCsrSymbolPpr(graph.symGraph, pprSeeds, functionsByFile, effectiveSignals, { alpha });
      vec = symRes.fileMaxScores;
      pprSymbolsByFile = symRes.pprSymbolsByFile;
    } else {
      const liteCsr = buildCsrFromRowMaps(graph.out || []);
      const { vec: sVec, hasMass } = buildSeedVector(graph, pprSeeds);
      if (!hasMass) {
        vec = sVec;
      } else {
        let r = new Float64Array(sVec);
        for (let iter = 0; iter < 32; iter++) {
          const next = new Float64Array(liteCsr.n);
          let dangling = 0;
          for (let u = 0; u < liteCsr.n; u++) {
            const ru = r[u];
            if (ru === 0) continue;
            const sPtr = liteCsr.rowPtr[u];
            const ePtr = liteCsr.rowPtr[u + 1];
            if (sPtr === ePtr) { dangling += ru; continue; }
            const scale = (1 - alpha) * ru;
            for (let e = sPtr; e < ePtr; e++) next[liteCsr.colIdx[e]] += scale * liteCsr.val[e];
            if (liteCsr.selfRetain && liteCsr.selfRetain[u] > 0) next[u] += scale * liteCsr.selfRetain[u];
          }
          const teleport = alpha + (1 - alpha) * dangling;
          let l1 = 0;
          for (let i = 0; i < liteCsr.n; i++) {
            next[i] += teleport * sVec[i];
            l1 += Math.abs(next[i] - r[i]);
          }
          r = next;
          if (l1 < 1e-6) break;
        }
        vec = r;
      }
    }
    const gList = [];
    for (let i = 0; i < graph.files.length; i++) {
      if (vec[i] > 0) {
        gList.push({ file: graph.files[i], score: vec[i] });
        pprScores.set(graph.files[i], vec[i]);
      }
    }
    gList.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
    const orderedGraph = excludeSet
      ? [...gList.filter((x) => !excludeSet.has(x.file)), ...gList.filter((x) => excludeSet.has(x.file))]
      : gList;
    for (let i = 0; i < orderedGraph.length; i++) {
      graphRank.set(orderedGraph[i].file, i + 1);
    }
  }

  // 1-Hop Coupled Companion Channel around Top-2 direct core anchors (active on real repos >= 10 files)
  const topAnchors = [];
  for (const map of [structuredRank, symbolRank, lexicalRank]) {
    for (const [f, rk] of map.entries()) {
      if (rk <= 2 && !(excludeSet && excludeSet.has(f)) && !topAnchors.includes(f)) {
        topAnchors.push(f);
        if (topAnchors.length >= 2) break;
      }
    }
    if (topAnchors.length >= 2) break;
  }
  const companionRank = buildCoupledCompanionRanks(graph, topAnchors, excludeSet, effectiveSignals, { includeAux });

  const allFiles = new Set([
    ...lexicalRank.keys(),
    ...symbolRank.keys(),
    ...semanticRank.keys(),
    ...commitRank.keys(),
    ...graphRank.keys(),
    ...structuredRank.keys(),
    ...companionRank.keys()
  ]);

  const baseScoreByFile = new Map();
  for (const file of allFiles) {
    let base = 0;
    const rLex = lexicalRank.get(file);
    const rSym = symbolRank.get(file);
    const rSem = semanticRank.get(file);
    const rCommit = commitRank.get(file);
    const rGraph = graphRank.get(file);
    const rStruct = structuredRank.get(file);
    if (rLex) base += 1 / (rrfK + rLex);
    if (rSym) base += 1 / (rrfK + rSym);
    if (rSem) base += 1 / (rrfK + rSem);
    if (rCommit) base += 1 / (rrfK + rCommit);
    if (rGraph) base += 1 / (rrfK + rGraph);
    if (rStruct) base += 1 / (rrfK + rStruct);
    baseScoreByFile.set(file, base);
  }

  let anchorFloorScore = Infinity;
  for (const a of topAnchors) {
    const aScore = baseScoreByFile.get(a) || 0;
    if (aScore > 0 && aScore < anchorFloorScore) anchorFloorScore = aScore;
  }

  const unseenCore = [];
  const unseenAux = [];
  const seenScored = [];
  const enableAuxTier = !includeAux && candidatePoolFiles.length >= 12;

  for (const file of allFiles) {
    const rLex = lexicalRank.get(file) || null;
    const rSym = symbolRank.get(file) || null;
    const rSem = semanticRank.get(file) || null;
    const rCommit = commitRank.get(file) || null;
    const rGraph = graphRank.get(file) || null;
    const rStruct = structuredRank.get(file) || null;
    const comp = companionRank.get(file) || null;
    const rComp = comp ? comp.rank : null;
    const isPureGraph = !rLex && !rSym && !rSem && !rCommit && !rStruct && Boolean(rGraph || rComp);

    // Unweighted Cormack RRF(k = 60) with Top-2 anchor monotonicity ceiling on companion bonus
    const baseScore = baseScoreByFile.get(file) || 0;
    let score = baseScore;
    if (comp) {
      const parentScore = baseScoreByFile.get(comp.parentAnchor) || 0;
      const ceilingAnchor = Number.isFinite(anchorFloorScore) ? Math.min(parentScore, anchorFloorScore) : parentScore;
      if (ceilingAnchor > baseScore) {
        const compBonus = 1 / (rrfK + comp.rank);
        score = Math.min(baseScore + compBonus, Math.max(baseScore, ceilingAnchor - 1e-5 * comp.rank));
      }
    }
    if (!(score > 0)) continue;

    const isSeen = Boolean(excludeSet && excludeSet.has(file));
    const bestDirectRank = Math.min(rLex ?? Infinity, rSym ?? Infinity, rStruct ?? Infinity, rSem ?? Infinity, rCommit ?? Infinity);
    const entry = {
      file,
      score,
      bestDirectRank,
      zone: isPureGraph ? 'graph' : 'direct',
      seen: isSeen,
      ppr: pprScores.get(file) || 0,
      channels: {
        ftsRank: rLex,
        symbolRank: rSym,
        semanticRank: rSem,
        commitRank: rCommit,
        graphRank: rGraph,
        structuredRank: rStruct,
        companionRank: rComp,
        ppr: Number((pprScores.get(file) || 0).toFixed(6))
      }
    };
    if (isSeen) {
      seenScored.push(entry);
    } else if (enableAuxTier && isSecondaryNonCoreFile(file, effectiveSignals, { includeAux })) {
      unseenAux.push(entry);
    } else {
      unseenCore.push(entry);
    }
  }

  const cmp = (a, b) => (
    (Math.abs(b.score - a.score) > 1e-12 ? b.score - a.score : 0)
    || a.bestDirectRank - b.bestDirectRank
    || b.ppr - a.ppr
    || a.file.localeCompare(b.file)
  );
  // Demote pass-through TS/JS `index.ts` barrels behind their concrete re-exported implementation files when present
  const pureBarrels = graph?.pureBarrelTargets;
  if (pureBarrels?.size > 0 && unseenCore.length >= 2) {
    const coreByFile = new Map(unseenCore.map((item) => [item.file, item]));
    for (const [barrelFile, targets] of pureBarrels.entries()) {
      const barrelEntry = coreByFile.get(barrelFile);
      if (!barrelEntry) continue;
      let minConcreteScore = Infinity;
      for (const tFile of targets) {
        const tEntry = coreByFile.get(tFile);
        if (tEntry && tEntry.score < minConcreteScore) minConcreteScore = tEntry.score;
      }
      if (Number.isFinite(minConcreteScore) && barrelEntry.score >= minConcreteScore) {
        barrelEntry.score = Math.max(1e-6, minConcreteScore * 0.92);
      }
    }
  }

  unseenCore.sort(cmp);
  unseenAux.sort(cmp);
  seenScored.sort(cmp);

  const diversifiedCore = applyBasenameCloneDiversity(unseenCore, seeds);
  if (diversifiedCore.length > 0 && unseenAux.length > 0) {
    const minCore = diversifiedCore[diversifiedCore.length - 1].score;
    const maxAux = unseenAux[0].score || 1;
    const auxScale = maxAux >= minCore ? (minCore / (maxAux * 1.5)) : 1;
    for (const item of unseenAux) item.score *= auxScale;
  }
  const unseenScored = [...diversifiedCore, ...unseenAux];

  // SERBench Set-Complement: unseen candidates strictly precede seen candidates;
  // adjust seen display scores only if they backfill after unseen so score monotonicity holds.
  if (unseenScored.length > 0 && seenScored.length > 0) {
    const minUnseenScore = unseenScored[unseenScored.length - 1].score;
    const maxSeenScore = seenScored[0].score || 1;
    const scale = maxSeenScore >= minUnseenScore ? (minUnseenScore / (maxSeenScore * 2)) : 1;
    for (const item of seenScored) item.score *= scale;
  }

  const combined = [...unseenScored, ...seenScored];
  const topSlice = applyOptionalPureGraphCap(combined, k, maxPureGraph).map(
    ({ file, score, zone, seen, channels }) => ({ file, score, zone, seen, channels })
  );

  return {
    total: combined.length,
    topSlice,
    pprSymbolsByFile
  };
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
      const score = sw + (out[u]?.get(targetIdx) || 0);
      list.push({ from, type: info.type, score, hasSeed: sw > 0 });
    }
    return list;
  }
  for (let u = 0; u < out.length; u++) {
    const transW = out[u]?.get(targetIdx) || 0;
    if (u === targetIdx || transW <= 0) continue;
    const from = graph.files[u];
    const sw = getSeedWeight(normSeeds, from, u);
    list.push({ from, type: 'EDGE', score: sw + transW, hasSeed: sw > 0 });
  }
  return list;
}

export function explainRank(graph, seeds, file) {
  const norm = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const seedTerms = getSeedMatchedTerms(seeds, norm);
  const normSeeds = normalizeSeedLookup(seeds);
  const targetIdx = graph?.idx?.get(norm);
  const seedWeight = getSeedWeight(normSeeds, norm, targetIdx ?? -1);
  const isSeed = Boolean(seedWeight > 0 || seedTerms.length > 0);
  if (targetIdx === undefined) return { isSeed, seedTerms, via: [] };
  const candidates = collectExplainCandidates(graph, seeds, targetIdx);
  candidates.sort((a, b) => Number(b.hasSeed) - Number(a.hasSeed) || b.score - a.score || a.from.localeCompare(b.from));
  return {
    isSeed,
    seedTerms,
    via: candidates.slice(0, 3).map(({ from, type }) => ({ from, type }))
  };
}

export function queryCbmFileExports(projectRoot, relFile, { handle } = {}) {
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;
  const norm = String(relFile || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!h || !norm) return [];
  const rows = h.db.prepare(
    "SELECT name, label, start_line, end_line, properties FROM nodes WHERE project = ? AND file_path = ? AND label IN ('Function', 'Method', 'Class', 'Struct', 'Interface', 'Type', 'Trait', 'Enum', 'Route') ORDER BY start_line ASC, id ASC"
  ).all(h.project, norm);
  const rawSyms = rows.map((r) => {
    const p = parseJsonPropsSafe(r.properties);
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

/**
 * Ranks AST symbols inside a file for a query using unweighted Cormack RRF(k=60)
 * across: (1) SQLite FTS5 chunk BM25 rank, (2) Symbol-level IDF-PPR rank, and (3) Exported symbol fallback.
 */
export function rankFileSymbols(projectRoot, relFile, query, {
  handle = undefined,
  functionsByFile = null,
  pprSymbolsByFile = null,
  limit = 3
} = {}) {
  const norm = String(relFile || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm) return [];
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;

  let ftsSyms = functionsByFile?.get(norm) || null;
  if (!ftsSyms && projectRoot && query) {
    const terms = tokenizeRankQuery(query);
    if (terms.length > 0) {
      const fts = querySqliteFtsChunks(projectRoot, terms, [norm], tokenizeDualText, { handle: h });
      ftsSyms = fts.functionsByFile.get(norm) || [];
    }
  }
  const pprSyms = pprSymbolsByFile?.get(norm) || [];
  const exportedSyms = h ? queryCbmFileExports(projectRoot, norm, { handle: h }) : [];

  // Query token overlap rank on symbol name / qualified name
  const queryWordSet = new Set(tokenizeDualText(query || '', { includeCjkGrams: false }));
  const byKey = new Map();
  const upsert = (s) => {
    const key = `${s.name}:${s.startLine}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: s.name,
        label: s.label || 'Function',
        qn: s.qn || s.name,
        startLine: Number(s.startLine || 0),
        endLine: Number(s.endLine || 0),
        rrf: 0,
        isExported: Boolean(s.isExported)
      });
    } else if (s.isExported) {
      byKey.get(key).isExported = true;
    }
    return byKey.get(key);
  };

  if (Array.isArray(ftsSyms)) {
    for (let i = 0; i < ftsSyms.length; i++) {
      upsert(ftsSyms[i]).rrf += 1 / (CORMACK_RRF_K + i + 1);
    }
  }
  for (let i = 0; i < pprSyms.length; i++) {
    upsert(pprSyms[i]).rrf += 1 / (CORMACK_RRF_K + i + 1);
  }
  for (let i = 0; i < exportedSyms.length; i++) {
    const rec = upsert({ ...exportedSyms[i], isExported: true });
    // Exported symbols act as tie-breaker / zero-overlap structural summary
    if (rec.rrf === 0) rec.rrf += 1 / (CORMACK_RRF_K + 100 + i + 1);
  }

  // Name-token match rank channel
  const nameMatches = [];
  for (const rec of byKey.values()) {
    const symToks = tokenizeDualText(`${rec.qn} ${rec.name}`, { includeCjkGrams: false });
    let hits = 0;
    for (const t of symToks) if (queryWordSet.has(t)) hits++;
    if (hits > 0) nameMatches.push({ rec, hits });
  }
  nameMatches.sort((a, b) => b.hits - a.hits || a.rec.startLine - b.rec.startLine);
  for (let i = 0; i < nameMatches.length; i++) {
    nameMatches[i].rec.rrf += 1 / (CORMACK_RRF_K + i + 1);
  }

  return [...byKey.values()]
    .sort((a, b) => b.rrf - a.rrf || Number(b.isExported) - Number(a.isExported) || a.startLine - b.startLine)
    .slice(0, limit)
    .map(({ name, label, qn, startLine, endLine, rrf }) => ({
      name,
      label,
      qn,
      startLine,
      endLine,
      score: Number(rrf.toFixed(6))
    }));
}

/**
 * Ranks repository-level functions across top candidate files (`path:Class.method` / `path:func`)
 * for LocAgent / SWE-bench function-level localization (`Func@5`, `Func@10`) via globally calibrated RRF(k=60).
 */
export function rankRepositoryFunctions(projectRoot, query, topFiles, {
  handle = undefined,
  limit = 15,
  graph: preGraph = undefined,
  seeds: preSeeds = undefined,
  pprSymbolsByFile: prePprSymbols = undefined,
  functionsByFile: preFunctionsByFile = undefined
} = {}) {
  if (!Array.isArray(topFiles) || topFiles.length === 0) return [];
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;
  const graph = preGraph !== undefined ? preGraph : (h ? loadRankGraph(projectRoot, { handle: h }) : null);
  const seeds = preSeeds !== undefined ? preSeeds : scoreSeeds(projectRoot, query, { handle: h, files: topFiles });
  const seedMeta = getSeedMeta(seeds);
  const functionsByFile = preFunctionsByFile || seedMeta?.functionsByFile || null;
  const pprSymbolsByFile = prePprSymbols || (graph
    ? rankCandidatesRrf(graph, { seeds, k: topFiles.length }).pprSymbolsByFile
    : new Map());

  // Load class/struct/trait spans per file to format `Class.method` identifiers accurately
  const classesByFile = new Map();
  if (h) {
    const stmt = h.db.prepare(
      "SELECT name, start_line, end_line FROM nodes WHERE project = ? AND file_path = ? AND label IN ('Class', 'Struct', 'Trait', 'Interface') ORDER BY start_line ASC"
    );
    for (const f of topFiles) {
      try {
        classesByFile.set(f, stmt.all(h.project, f).map((r) => ({
          name: r.name,
          startLine: Number(r.start_line || 0),
          endLine: Number(r.end_line || 0)
        })));
      } catch {
        classesByFile.set(f, []);
      }
    }
  }

  const formatFuncId = (file, sym) => {
    const classes = classesByFile.get(file) || [];
    const enclosing = classes.find((c) => c.startLine <= sym.startLine && c.endLine >= sym.endLine && c.name !== sym.name);
    if (sym.name === '__init__' && enclosing) return `${file}:${enclosing.name}`;
    if ((sym.label === 'Method' || enclosing) && enclosing) return `${file}:${enclosing.name}.${sym.name}`;
    const qParts = String(sym.qn || '').split('.');
    if (sym.label === 'Method' && qParts.length >= 2) {
      return `${file}:${qParts[qParts.length - 2]}.${sym.name}`;
    }
    return `${file}:${sym.name}`;
  };

  // Build query token weights using Corpus IDF when available
  const queryTerms = tokenizeRankQuery(query || '').filter((t) => !t.isCjkGram);
  const idfMap = seedMeta?.idfByTerm || null;

  // Collect candidate symbols across topFiles for globally calibrated RRF(k=60)
  const pool = new Map();
  const upsertCand = (id, fileRank, startLine) => {
    let rec = pool.get(id);
    if (!rec) {
      rec = { id, fileRank, startLine, ftsScore: 0, pprScore: 0, nameOverlap: 0, fallbackOrder: Infinity };
      pool.set(id, rec);
    } else if (fileRank < rec.fileRank) {
      rec.fileRank = fileRank;
    }
    return rec;
  };

  let fallbackCounter = 0;
  for (let fi = 0; fi < topFiles.length; fi++) {
    const file = topFiles[fi];
    const fileRank = fi + 1;

    let ftsSyms = functionsByFile?.get(file) || null;
    if (!ftsSyms && projectRoot && queryTerms.length > 0) {
      const fts = querySqliteFtsChunks(projectRoot, queryTerms, [file], tokenizeDualText, { handle: h });
      ftsSyms = fts.functionsByFile.get(file) || [];
    }
    const pprSyms = pprSymbolsByFile?.get(file) || [];
    const exportedSyms = h ? queryCbmFileExports(projectRoot, file, { handle: h }) : [];

    // Also pull all callable AST nodes in top-3 files so helper methods matched via identifier overlap aren't missed
    let astSyms = [];
    if (h && fi < 5) {
      try {
        astSyms = h.db.prepare(
          "SELECT name, label, qualified_name AS qn, start_line AS startLine, end_line AS endLine FROM nodes WHERE project = ? AND file_path = ? AND label IN ('Function', 'Method') ORDER BY start_line ASC LIMIT 80"
        ).all(h.project, file);
      } catch { astSyms = []; }
    }

    const fileHasCallable = [...(ftsSyms || []), ...pprSyms, ...astSyms, ...exportedSyms].some((s) => s.label !== 'Class');
    const acceptSym = (s) => !fileHasCallable || s.label !== 'Class';

    for (const s of ftsSyms || []) {
      if (!acceptSym(s)) continue;
      const rec = upsertCand(formatFuncId(file, s), fileRank, Number(s.startLine || 0));
      if ((s.score || 0) > rec.ftsScore) rec.ftsScore = Number(s.score || 0);
    }
    for (const s of pprSyms) {
      if (!acceptSym(s)) continue;
      const rec = upsertCand(formatFuncId(file, s), fileRank, Number(s.startLine || 0));
      if ((s.ppr || 0) > rec.pprScore) rec.pprScore = Number(s.ppr || 0);
    }
    for (const s of astSyms) {
      if (!acceptSym(s)) continue;
      upsertCand(formatFuncId(file, s), fileRank, Number(s.startLine || 0));
    }
    for (const s of exportedSyms) {
      if (!acceptSym(s)) continue;
      const rec = upsertCand(formatFuncId(file, s), fileRank, Number(s.startLine || 0));
      if (rec.fallbackOrder === Infinity) rec.fallbackOrder = ++fallbackCounter;
    }
  }

  for (const rec of pool.values()) {
    const symPart = rec.id.slice(rec.id.indexOf(':') + 1);
    const symToks = new Set(tokenizeDualText(symPart, { includeCjkGrams: false }));
    let overlap = 0;
    for (const qt of queryTerms) {
      if (symToks.has(qt.term)) {
        const idf = idfMap?.get(qt.term) ?? (qt.isCompound ? 2.5 : 1.0);
        overlap += idf * (qt.isCompound ? 1.5 : 1.0);
      }
    }
    rec.nameOverlap = overlap;
  }

  const allCands = [...pool.values()];
  const ftsOrder = allCands.filter((c) => c.ftsScore > 0).sort((a, b) => b.ftsScore - a.ftsScore || a.fileRank - b.fileRank);
  const pprOrder = allCands.filter((c) => c.pprScore > 0).sort((a, b) => b.pprScore - a.pprScore || a.fileRank - b.fileRank);
  const nameOrder = allCands.filter((c) => c.nameOverlap > 0).sort((a, b) => b.nameOverlap - a.nameOverlap || a.fileRank - b.fileRank);

  const ftsGlobalRank = new Map(ftsOrder.map((c, i) => [c.id, i + 1]));
  const pprGlobalRank = new Map(pprOrder.map((c, i) => [c.id, i + 1]));
  const nameGlobalRank = new Map(nameOrder.map((c, i) => [c.id, i + 1]));

  const scored = [];
  for (const c of allCands) {
    let rrf = 1 / (CORMACK_RRF_K + c.fileRank);
    const rFts = ftsGlobalRank.get(c.id);
    const rPpr = pprGlobalRank.get(c.id);
    const rName = nameGlobalRank.get(c.id);
    if (rFts) rrf += 1 / (CORMACK_RRF_K + rFts);
    if (rPpr) rrf += 1 / (CORMACK_RRF_K + rPpr);
    if (rName) rrf += 1 / (CORMACK_RRF_K + rName);
    if (!rFts && !rPpr && !rName) {
      if (c.fallbackOrder < Infinity) rrf += 1 / (CORMACK_RRF_K + 100 + c.fallbackOrder);
      else continue;
    }
    scored.push({ id: c.id, rrf, fileRank: c.fileRank, startLine: c.startLine });
  }

  return scored
    .sort((a, b) => b.rrf - a.rrf || a.fileRank - b.fileRank || a.startLine - b.startLine || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((x) => x.id);
}
