// 基于 CBM 静态导入闭包的 <= 3 跳多语言单测与夹具反向追踪（无 CBM 时优雅降级，<= 350 行）
import { openCbmGraphHandle } from './cockpit-cbm.mjs';

export const IR_TEST_RE = /(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\.[a-z0-9]+$|-fixtures\.[a-z0-9]+$|^runner\/self-test\.mjs$|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs)$/i;

const IR_EXCLUDE_PREFIX_RE = /^(?:归档|参考|设计|证据)\/|(?:^|\/)(?:node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.deps|dist|_dist|coverage|reports|\.stryker-tmp)\//i;

export function normalizeImpactRelPath(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
}

function sortedUniqueSeedFiles(seedFiles) {
  const seen = new Set();
  for (const raw of seedFiles || []) {
    const norm = normalizeImpactRelPath(raw);
    if (norm) seen.add(norm);
  }
  return [...seen].sort();
}

function addNormalizedNeighbors(adjMap, rawKey, rawVals) {
  const key = normalizeImpactRelPath(rawKey);
  if (!key || rawVals == null || typeof rawVals === 'string') return;
  if (typeof rawVals[Symbol.iterator] !== 'function') return;
  let bucket = adjMap.get(key);
  if (!bucket) {
    bucket = new Set();
    adjMap.set(key, bucket);
  }
  for (const item of rawVals) {
    const norm = normalizeImpactRelPath(item);
    if (norm) bucket.add(norm);
  }
}

function normalizeReverseAdj(revAdj) {
  const rawBuckets = new Map();
  if (revAdj instanceof Map) {
    for (const [k, v] of revAdj.entries()) addNormalizedNeighbors(rawBuckets, k, v);
  } else if (revAdj && typeof revAdj === 'object') {
    for (const k of Object.keys(revAdj)) addNormalizedNeighbors(rawBuckets, k, revAdj[k]);
  }
  const normalized = new Map();
  for (const [k, set] of rawBuckets.entries()) {
    if (set.size > 0) normalized.set(k, [...set].sort());
  }
  return normalized;
}

function expandMultiHopStep(normRevAdj, frontier, hop, visited, found) {
  const next = [];
  for (const node of frontier) {
    for (const caller of normRevAdj.get(node.file) || []) {
      if (visited.has(caller)) continue;
      visited.add(caller);
      const nextPath = [...node.path, caller];
      if (IR_TEST_RE.test(caller)) {
        found.push({ file: caller, hops: hop, path: nextPath });
        continue;
      }
      next.push({ file: caller, path: nextPath });
    }
  }
  return next;
}

export function collectMultiHopTestsFromReverseAdj(revAdj, seedFiles, maxHops = 3) {
  const seeds = sortedUniqueSeedFiles(seedFiles);
  if (seeds.length === 0 || !(Number.isFinite(maxHops) && maxHops >= 1)) return [];
  const cap = Math.floor(maxHops);
  const normRevAdj = normalizeReverseAdj(revAdj);
  const visited = new Set(seeds);
  let frontier = seeds.map((s) => ({ file: s, path: [s] }));
  const found = [];
  for (let hop = 1; hop <= cap && frontier.length > 0; hop++) {
    frontier = expandMultiHopStep(normRevAdj, frontier, hop, visited, found);
  }
  return found.sort((a, b) => a.hops - b.hops || a.file.localeCompare(b.file));
}

function queryCbmReverseImportAdj(handle) {
  if (typeof handle?.db?.prepare !== 'function') return new Map();
  let rows = [];
  try {
    rows = handle.db.prepare(`
      SELECT DISTINCT s.file_path AS src, t.file_path AS dst
      FROM edges e
      JOIN nodes s ON s.id = e.source_id
      JOIN nodes t ON t.id = e.target_id
      WHERE e.type IN ('IMPORTS', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'OVERRIDE', 'DECORATES', 'TESTS', 'TESTS_FILE', 'CONFIGURES', 'DEPENDS_ON')
        AND e.project = ?
        AND s.file_path != '' AND t.file_path != '' AND s.file_path != t.file_path
      ORDER BY s.file_path ASC
    `).all(handle.project);
  } catch {
    return new Map();
  }
  const revAdj = new Map();
  for (const row of rows || []) {
    const src = normalizeImpactRelPath(row?.src);
    const dst = normalizeImpactRelPath(row?.dst);
    if (!src || !dst || src === dst) continue;
    if (IR_EXCLUDE_PREFIX_RE.test(src) || IR_EXCLUDE_PREFIX_RE.test(dst)) continue;
    if (!revAdj.has(dst)) revAdj.set(dst, []);
    revAdj.get(dst).push(src);
  }
  return revAdj;
}

function appendTerminalTestCalls(handle, reverse) {
  const evidence = new Map();
  const rows = handle.db.prepare(`
    SELECT s.file_path AS src, t.file_path AS dst, t.name AS symbol, COUNT(DISTINCT s.id) AS frequency
    FROM edges e JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id
    WHERE e.type = 'CALLS' AND e.project = ? AND s.project = ? AND t.project = ?
      AND s.file_path != '' AND t.file_path != '' AND s.file_path != t.file_path
    GROUP BY s.file_path, t.file_path, t.name
    ORDER BY src, dst, frequency DESC, symbol
  `).all(handle.project, handle.project, handle.project);
  for (const row of rows) {
    const test = normalizeImpactRelPath(row.src);
    const production = normalizeImpactRelPath(row.dst);
    if (!test || !production || !row.symbol || !IR_TEST_RE.test(test) || IR_TEST_RE.test(production)
        || IR_EXCLUDE_PREFIX_RE.test(test) || IR_EXCLUDE_PREFIX_RE.test(production)) continue;
    const importers = reverse.get(production) ?? [];
    if (importers.includes(test)) continue;
    importers.push(test);
    reverse.set(production, importers);
    evidence.set(JSON.stringify([production, test]), row.symbol);
  }
  return evidence;
}

export function irInferMultiHopTests(projectRoot, seedFiles, { maxHops = 3, handle = undefined, includeTestCalls = false } = {}) {
  const seeds = sortedUniqueSeedFiles(seedFiles);
  if (seeds.length === 0 || !(Number.isFinite(maxHops) && maxHops >= 1)) return [];
  const h = handle !== undefined ? handle : openCbmGraphHandle(projectRoot);
  if (!h || !h.db || !h.project) return [];
  const revAdj = queryCbmReverseImportAdj(h);
  let evidence;
  if (includeTestCalls) {
    try { evidence = appendTerminalTestCalls(h, revAdj); } catch { /* retain import results if CALLS are unavailable */ }
  }
  const tests = collectMultiHopTestsFromReverseAdj(revAdj, seeds, maxHops);
  if (!evidence) return tests;
  return tests.map((test) => {
    const call = evidence?.get(JSON.stringify([test.path.at(-2), test.file]));
    return call ? { ...test, testCall: call } : test;
  });
}

export function formatMultiHopSectionLines(multiHopTests, secNum) {
  const list = Array.isArray(multiHopTests) ? multiHopTests : [];
  const lines = [`${secNum}. 多跳覆盖单测（≤3 跳，CBM 反向导入闭包 ${list.length} 个）：`];
  for (const t of list) {
    lines.push(`   · ${t.file} [${t.hops}跳: ${t.path.join(' ← ')}]`);
  }
  return lines;
}
