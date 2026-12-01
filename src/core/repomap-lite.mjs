// Lightweight multi-language RepoMap fallback graph (Aider Apache-2.0 IDF * sqrt(tf) edge weights, zero external deps)
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { readCachedBodyDoc } from './body-bm25.mjs';
import { buildTsMonorepoEdges } from './ts-monorepo-resolver.mjs';
import { extractGitCochangeEdges } from './git-cochange.mjs';

const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs|rb|php)$|Tests?\.(?:java|kt|cs|swift|ts|js)$/i;
const GENERIC_STEMS = new Set([
  'init', '__init__', 'index', 'main', 'mod', 'lib', 'app', 'base', 'common',
  'util', 'utils', 'helper', 'helpers', 'types', 'config', 'setup', 'conftest', 'test', 'tests', 'spec'
]);
const MAX_IMPORT_READ_BYTES = 24576;
const LITE_GRAPH_CACHE = new Map();
const LITE_GRAPH_CACHE_MAX = 8;

export function isLiteTestFile(relPath) {
  return TEST_PATH_RE.test(String(relPath || '').replace(/\\/g, '/'));
}

function normalizeStem(rawStem) {
  let s = rawStem
    .replace(/\.(?:test|spec)$/i, '')
    .replace(/^test[_-]/i, '')
    .replace(/[_-](?:test|spec|tests|specs)$/i, '')
    .replace(/(?:Tests?|Specs?)$/, '');
  s = s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return s;
}

export function canonicalTestSourceKeys(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const slash = norm.lastIndexOf('/');
  const fileName = slash >= 0 ? norm.slice(slash + 1) : norm;
  const dot = fileName.lastIndexOf('.');
  const rawStem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const stem = normalizeStem(rawStem);
  if (!stem || stem.length < 3 || GENERIC_STEMS.has(stem)) return [];

  const keys = [{ key: `stem:${stem}` }];
  const dirParts = (slash >= 0 ? norm.slice(0, slash) : '')
    .split('/')
    .filter((seg) => seg && !/^(?:src|lib|pkg|app|tests?|__tests__|specs?|unit|integration)$/i.test(seg));
  if (dirParts.length > 0) {
    const parent = dirParts[dirParts.length - 1].toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (parent && parent.length >= 2 && parent !== stem) {
      keys.push({ key: `dir:${parent}/${stem}` });
    }
  }
  return keys;
}

export function buildSourceTestEdges(files) {
  const totalFiles = files.length;
  const sourcesByKey = new Map();
  const testsByKey = new Map();

  for (let i = 0; i < totalFiles; i++) {
    const file = files[i];
    const isTest = isLiteTestFile(file);
    const targetMap = isTest ? testsByKey : sourcesByKey;
    for (const { key } of canonicalTestSourceKeys(file)) {
      let arr = targetMap.get(key);
      if (!arr) {
        arr = [];
        targetMap.set(key, arr);
      }
      arr.push(i);
    }
  }

  const edges = [];
  const seenPair = new Set();
  for (const [key, tests] of testsByKey) {
    const sources = sourcesByKey.get(key);
    if (!sources || sources.length === 0) continue;
    // Parameter-free IDF of the stem/directory pairing: ln(1 + N / (df + 1))
    const df = sources.length + tests.length;
    const weight = Math.log(1 + totalFiles / (df + 1));
    if (!(weight > 0)) continue;
    for (const u of sources) {
      for (const v of tests) {
        if (u === v) continue;
        const pairKey = u < v ? `${u}:${v}` : `${v}:${u}`;
        if (seenPair.has(pairKey)) continue;
        seenPair.add(pairKey);
        edges.push({ u, v, weight, type: 'SOURCE_TEST' });
      }
    }
  }
  return edges;
}

function readBoundedHead(absPath) {
  try {
    const st = statSync(absPath);
    if (st.size <= MAX_IMPORT_READ_BYTES) return readFileSync(absPath, 'utf8');
    const fd = openSync(absPath, 'r');
    try {
      const buf = Buffer.allocUnsafe(MAX_IMPORT_READ_BYTES);
      const n = readSync(fd, buf, 0, MAX_IMPORT_READ_BYTES, 0);
      return buf.subarray(0, n).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

function buildPathLookup(files) {
  const exact = new Map();
  const noExt = new Map();
  const tailModule = new Map();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    exact.set(f, i);
    const stripped = f.replace(/\.[^/.]+$/, '');
    if (!noExt.has(stripped)) noExt.set(stripped, i);
    if (stripped.endsWith('/index') || stripped.endsWith('/__init__') || stripped.endsWith('/mod')) {
      const dirKey = stripped.slice(0, stripped.lastIndexOf('/'));
      if (dirKey && !noExt.has(dirKey)) noExt.set(dirKey, i);
    }
    const parts = stripped.split('/');
    for (let len = Math.min(3, parts.length); len >= 1; len--) {
      const suffix = parts.slice(-len).join('/');
      if (suffix.length < 4) continue;
      let list = tailModule.get(suffix);
      if (!list) {
        list = [];
        tailModule.set(suffix, list);
      }
      if (list.length < 4) list.push(i);
    }
  }
  return { exact, noExt, tailModule };
}

function extractImportSpecs(text) {
  const specs = [];
  for (const m of text.matchAll(/(?:import|export)\s+[^;\n]*?\sfrom\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const s = m[1] || m[2];
    if (s) specs.push({ kind: 'js', spec: s });
  }
  for (const m of text.matchAll(/^\s*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\b|^\s*import\s+([A-Za-z_][A-Za-z0-9_.]*)/gm)) {
    const s = m[1] || m[2];
    if (s) specs.push({ kind: 'py', spec: s });
  }
  for (const m of text.matchAll(/^\s*#include\s+"([^"]+)"/gm)) {
    specs.push({ kind: 'rel', spec: m[1] });
  }
  for (const m of text.matchAll(/^\s*use\s+(?:crate|super|self)::([A-Za-z0-9_:]+)/gm)) {
    specs.push({ kind: 'rs', spec: m[1].replace(/::/g, '/') });
  }
  return specs;
}

function resolveImportTargets(fromFile, item, lookup) {
  const fromDir = dirname(fromFile).replace(/\\/g, '/');
  const tryKey = (k) => {
    const clean = posix.normalize(k).replace(/^\.\//, '');
    if (lookup.exact.has(clean)) return [lookup.exact.get(clean)];
    const stripped = clean.replace(/\.[^/.]+$/, '');
    if (lookup.noExt.has(stripped)) return [lookup.noExt.get(stripped)];
    return [];
  };
  if (item.kind === 'js' || item.kind === 'rel') {
    if (item.spec.startsWith('.')) return tryKey(posix.join(fromDir === '.' ? '' : fromDir, item.spec));
    const direct = tryKey(item.spec);
    if (direct.length) return direct;
    return (lookup.tailModule.get(item.spec.replace(/\.[^/.]+$/, '')) || []).slice(0, 2);
  }
  if (item.kind === 'py') {
    const dots = item.spec.match(/^\.+/)?.[0]?.length || 0;
    const modPath = item.spec.slice(dots).replace(/\./g, '/');
    if (dots > 0) {
      let base = fromDir === '.' ? '' : fromDir;
      for (let d = 1; d < dots; d++) base = posix.dirname(base);
      const joined = modPath ? posix.join(base === '.' ? '' : base, modPath) : base;
      return tryKey(joined);
    }
    const direct = tryKey(modPath);
    if (direct.length) return direct;
    return (lookup.tailModule.get(modPath) || []).slice(0, 2);
  }
  if (item.kind === 'rs') {
    const parts = item.spec.split('/');
    for (let len = parts.length; len >= 1; len--) {
      const cand = parts.slice(0, len).join('/');
      const hit = lookup.tailModule.get(cand);
      if (hit && hit.length <= 2) return hit;
    }
  }
  return [];
}

function recordLiteEdge(rawOut, viaSources, u, v, w, type, forward) {
  rawOut[u].set(v, (rawOut[u].get(v) || 0) + w);
  let targetSources = viaSources.get(v);
  if (!targetSources) {
    targetSources = new Map();
    viaSources.set(v, targetSources);
  }
  const prev = targetSources.get(u);
  if (!prev || w > prev.weight) {
    targetSources.set(u, {
      fromIdx: u,
      type,
      weight: w,
      forward: forward ? { type, weight: w } : prev?.forward,
      reverse: !forward ? { type, weight: w } : prev?.reverse
    });
  }
}

export function buildLightweightRankGraph(projectRoot, files, { includeTests = false, maxSymbolRefFiles = 3000 } = {}) {
  const normFiles = files.map((f) => String(f).replace(/\\/g, '/'));
  const totalFiles = normFiles.length;
  const cacheKey = `${projectRoot}|${includeTests ? 't' : 'p'}|${totalFiles}|${normFiles[0] || ''}|${normFiles[totalFiles - 1] || ''}`;
  const cached = LITE_GRAPH_CACHE.get(cacheKey);
  if (cached) return cached;

  const idx = new Map(normFiles.map((f, i) => [f, i]));
  const rawOut = normFiles.map(() => new Map());
  const viaSources = new Map();
  if (totalFiles === 0) return { files: normFiles, idx, out: rawOut, viaSources, engine: 'repomap_lite' };

  const lookup = buildPathLookup(normFiles);
  const rawImports = [];
  const importInDegree = new Int32Array(totalFiles);

  for (let u = 0; u < totalFiles; u++) {
    const raw = readBoundedHead(join(projectRoot, normFiles[u]));
    if (!raw) continue;
    const seenTarget = new Map();
    for (const spec of extractImportSpecs(raw)) {
      for (const v of resolveImportTargets(normFiles[u], spec, lookup)) {
        if (v !== u) seenTarget.set(v, (seenTarget.get(v) || 0) + 1);
      }
    }
    for (const [v, tf] of seenTarget.entries()) {
      rawImports.push({ u, v, tf });
      importInDegree[v]++;
    }
  }

  // Supplement TS/JS monorepo tsconfig aliases, workspace packages, and 2-hop index.ts barrel re-exports
  const monoEdges = buildTsMonorepoEdges(projectRoot, normFiles, idx);
  for (const me of monoEdges) {
    rawImports.push({ u: me.u, v: me.v, tf: me.count });
    importInDegree[me.v]++;
  }

  // Aider repomap.py edge weighting: IDF(target) * sqrt(tf)
  for (const { u, v, tf } of rawImports) {
    const w = Math.log(1 + totalFiles / (importInDegree[v] + 1)) * Math.sqrt(tf);
    if (w > 0) {
      recordLiteEdge(rawOut, viaSources, u, v, w, 'IMPORTS', true);
      recordLiteEdge(rawOut, viaSources, v, u, w, 'IMPORTS', false);
    }
  }

  for (const ge of extractGitCochangeEdges(projectRoot, normFiles, idx)) {
    const w = Math.log(1 + totalFiles / 3) * Math.sqrt(ge.coCount) * ge.ochiai;
    if (w > 0) {
      recordLiteEdge(rawOut, viaSources, ge.u, ge.v, w, 'FILE_CHANGES_WITH', true);
      recordLiteEdge(rawOut, viaSources, ge.v, ge.u, w, 'FILE_CHANGES_WITH', false);
    }
  }

  if (includeTests) {
    for (const e of buildSourceTestEdges(normFiles)) {
      recordLiteEdge(rawOut, viaSources, e.u, e.v, e.weight, e.type, true);
      recordLiteEdge(rawOut, viaSources, e.v, e.u, e.weight, e.type, true);
    }
  }

  if (totalFiles <= maxSymbolRefFiles) {
    const symOwners = new Map();
    const symCallerCount = new Map();
    const docs = normFiles.map((f) => readCachedBodyDoc(join(projectRoot, f)));
    for (let i = 0; i < docs.length; i++) {
      for (const sym of docs[i].symbolTf.keys()) {
        if (sym.length < 4) continue;
        let owners = symOwners.get(sym);
        if (!owners) {
          owners = [];
          symOwners.set(sym, owners);
        }
        owners.push(i);
      }
    }
    for (let u = 0; u < docs.length; u++) {
      for (const tok of docs[u].bodyTf.keys()) {
        if (symOwners.has(tok)) {
          symCallerCount.set(tok, (symCallerCount.get(tok) || 0) + 1);
        }
      }
    }
    for (let u = 0; u < docs.length; u++) {
      for (const [tok, tf] of docs[u].bodyTf.entries()) {
        const owners = symOwners.get(tok);
        if (!owners || owners.length === 0) continue;
        const df = symCallerCount.get(tok) || 1;
        // Aider repomap.py weight * uniform homonym disambiguation (1 / |defs|)
        const w = (Math.log(1 + totalFiles / (df + 1)) * Math.sqrt(tf)) / owners.length;
        if (!(w > 0)) continue;
        for (const v of owners) {
          if (v === u) continue;
          recordLiteEdge(rawOut, viaSources, u, v, w, 'SYMBOL_REF', true);
          recordLiteEdge(rawOut, viaSources, v, u, w, 'SYMBOL_REF', false);
        }
      }
    }
  }

  const out = rawOut.map((row) => {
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

  const graph = {
    files: normFiles,
    idx,
    out,
    viaSources,
    pureBarrelTargets: monoEdges.pureBarrelTargets || null,
    engine: 'repomap_lite'
  };
  if (LITE_GRAPH_CACHE.size >= LITE_GRAPH_CACHE_MAX) {
    const oldest = LITE_GRAPH_CACHE.keys().next().value;
    if (oldest !== undefined) LITE_GRAPH_CACHE.delete(oldest);
  }
  LITE_GRAPH_CACHE.set(cacheKey, graph);
  return graph;
}
