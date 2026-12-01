// Multi-language query tokenization, SQLite FTS5 seed scoring, and CBM symbol channel ranker (L1 headless core, zero magic numbers)
import { existsSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import { CK_SKIP_DIRS } from './cockpit-cache.mjs';
import { expandCjkSoftwareTerms } from './cjk-code-lexicon.mjs';
import {
  BODY_STOP_WORDS,
  extractQuerySignals,
  isSecondaryNonCoreFile,
  purifyIssueQuery,
  scoreBodyBm25,
  tokenizeDualText
} from './body-bm25.mjs';

const RANK_SRC_EXT_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|svelte|vue|astro|py|pyi|pyx|pxd|go|rs|java|kt|kts|rb|php|c|cpp|cc|cxx|h|hpp|cs|swift|scala|proto|graphql|gql|sql|sh|bash|cmake|css|scss|less|glsl|wgsl)$/i;
const RANK_CFG_DOC_ALLOW_RE = /(?:^|\/)(?:Dockerfile(?:\.[A-Za-z0-9_.-]+)?|Makefile|CMakeLists\.txt|pyproject\.toml|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|package\.json|tsconfig(?:\.[A-Za-z0-9_.-]+)?\.json|jsconfig\.json|requirements(?:[-_][A-Za-z0-9_.-]+)?\.txt|setup\.cfg|tox\.ini)$|\.(?:toml|ya?ml|json|xml|gradle|properties|ini|cfg|conf|md|rst|html?)$/i;
const RANK_LOCK_OR_NOISE_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.ya?ml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum|flake\.lock|CHANGELOG[^/]*|CHANGES[^/]*|HISTORY[^/]*|NEWS[^/]*|RELEASE[_-]NOTES[^/]*|LICENSE[^/]*|COPYING[^/]*|NOTICE[^/]*|AUTHORS[^/]*|CONTRIBUTORS[^/]*|PATENTS[^/]*|CODE_OF_CONDUCT[^/]*|SECURITY\.md|\.eslintrc[^/]*|\.prettierrc[^/]*|\.stylelintrc[^/]*|tsconfig\.tsbuildinfo)$/i;
const RANK_NOISE_PATTERN_RE = /(?:[-_.]lock\.(?:json|ya?ml|toml|txt)|\.min\.[^/]+|\.map|\.snap|\.svg)$/i;
const RANK_EXCLUDE_RE = /(?:^|\/)(?:tests?|testsrc|testing|__tests__|spec|bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage|dist|build|out|target|vendor)(?:\/|$)|\.d\.[cm]?ts$|-fixtures\.[a-z0-9]+$|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|(^|\/)tests\.py$|_test\.(?:py|go|rs)$|(?:^|\/)Test[^/]*\.(?:java|kt|scala)$|[^/]*Tests?\.(?:java|kt|scala|cs|swift)$/i;
const MAX_NON_CODE_CANDIDATE_BYTES = 196608; // 192 KB cap blocks giant JSON/XML data dumps while keeping all real manifests
const SEED_TERMS_MAP = new WeakMap();
const SEED_META_MAP = new WeakMap();
const CORMACK_RRF_K = 60;
const SEEN_EPSILON = 1e-9;

export function isRankSourceFile(relPath, { includeTests = false } = {}) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || !RANK_SRC_EXT_RE.test(norm) || RANK_NOISE_PATTERN_RE.test(norm)) return false;
  if (includeTests) {
    return !/(?:^|\/)(?:bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage)(?:\/|$)/i.test(norm);
  }
  return !RANK_EXCLUDE_RE.test(norm);
}

export function isRankConfigOrDocFile(relPath, { includeTests = false, projectRoot = null } = {}) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || !RANK_CFG_DOC_ALLOW_RE.test(norm)) return false;
  if (RANK_LOCK_OR_NOISE_RE.test(norm) || RANK_NOISE_PATTERN_RE.test(norm)) return false;
  if (includeTests) {
    if (/(?:^|\/)(?:bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage)(?:\/|$)/i.test(norm)) {
      return false;
    }
  } else if (RANK_EXCLUDE_RE.test(norm)) {
    return false;
  }
  if (projectRoot) {
    try {
      const st = statSync(join(projectRoot, norm));
      if (st.size > MAX_NON_CODE_CANDIDATE_BYTES) return false;
    } catch { /* allow virtual/in-memory paths */ }
  }
  return true;
}

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3);
}

export function getSeedMatchedTerms(seeds, file) {
  if (!seeds || typeof seeds !== 'object') return [];
  const rec = SEED_TERMS_MAP.get(seeds);
  return rec ? (rec.get(file) || []) : [];
}

export function getSeedMeta(seeds) {
  if (!seeds || typeof seeds !== 'object') return null;
  return SEED_META_MAP.get(seeds) || null;
}

export function tokenizeRankQuery(query) {
  const raw = purifyIssueQuery(query);
  const termMap = new Map();
  for (const item of tokenizeDualText(raw, { includeCjkGrams: true, keepMeta: true })) {
    if (BODY_STOP_WORDS.has(item.term)) continue;
    if (item.term.charCodeAt(0) <= 127 && item.term.length <= 2 && !item.isCompound) continue;
    if (!termMap.has(item.term)) {
      termMap.set(item.term, {
        term: item.term,
        weight: 1,
        isCompound: item.isCompound,
        isCjk: Boolean(item.isCjk),
        isCjkGram: item.isCjkGram
      });
    } else if (item.isCompound) {
      termMap.get(item.term).isCompound = true;
    }
  }
  if (/[\u4e00-\u9fff]/.test(raw)) {
    for (const eng of expandCjkSoftwareTerms(raw)) {
      if (!termMap.has(eng) && !BODY_STOP_WORDS.has(eng) && eng.length >= 3) {
        termMap.set(eng, { term: eng, weight: 0.85, isCompound: false, isCjk: false, isCjkGram: false, isLexiconBridge: true });
      }
    }
  }
  return [...termMap.values()];
}

export function collectRankCandidateFiles(projectRoot, handle, opts = {}) {
  const includeTests = Boolean(opts.includeTests);
  const allowFn = (f) => (
    isRankSourceFile(f, { includeTests })
    || (opts.includeConfigDocs !== false && isRankConfigOrDocFile(f, { includeTests, projectRoot }))
  );
  if (Array.isArray(opts.files)) {
    return opts.files.map((f) => String(f).replace(/\\/g, '/')).filter(allowFn);
  }
  if (handle) {
    const rows = handle.db.prepare(
      "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
    ).all(handle.project);
    const indexed = rows.map((r) => String(r.file_path).replace(/\\/g, '/')).filter(allowFn);
    // Supplement CBM File nodes with unindexed framework & engineering manifest files if repo has them
    if (indexed.length > 0 && projectRoot && existsSync(projectRoot)) {
      const seenSet = new Set(indexed);
      for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
        const rel = relative(projectRoot, abs).split(sep).join('/');
        if (!seenSet.has(rel) && allowFn(rel)) {
          seenSet.add(rel);
          indexed.push(rel);
        }
      }
      return indexed.sort();
    }
    if (indexed.length > 0) return indexed;
  }
  if (!projectRoot || !existsSync(projectRoot)) return [];
  const out = [];
  for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(projectRoot, abs).split(sep).join('/');
    if (allowFn(rel)) out.push(rel);
  }
  return out.sort();
}

function queryFtsFileRanks(handle, term, fileSet, stableTies, includeTests) {
  const ranks = new Map();
  if (!handle) return ranks;
  const ftsTerm = `"${term.replace(/"/g, '')}"`;
  let rows = [];
  try {
    // SQLite row IDs can follow index creation order. Equal scores need a stable file key when requested.
    const ties = stableTies ? ', n.file_path ASC' : '';
    const testClause = includeTests ? '' : " AND n.file_path NOT LIKE 'tests/%'";
    rows = handle.db.prepare(
      `SELECT n.file_path FROM nodes_fts f JOIN nodes n ON n.id = f.rowid WHERE nodes_fts MATCH ? AND n.project = ? AND n.label != 'Section' AND n.file_path != ''${testClause} ORDER BY bm25(nodes_fts) ASC${ties} LIMIT 400`
    ).all(ftsTerm, handle.project);
  } catch {
    return ranks;
  }
  let idx = 0;
  for (const r of rows) {
    const norm = String(r.file_path || '').replace(/\\/g, '/');
    if (!fileSet.has(norm) || ranks.has(norm)) continue;
    ranks.set(norm, 1 / (CORMACK_RRF_K + idx + 1));
    idx++;
  }
  return ranks;
}

function queryExactSymbolRanks(handle, entities, fileSet, totalFiles) {
  const dfWeighted = new Map();
  if (!handle || entities.length === 0) return [];
  for (const ent of entities) {
    if (!ent) continue;
    try {
      const rows = handle.db.prepare(
        "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND lower(name) = ? AND label IN ('Function', 'Method', 'Class', 'Interface', 'Type', 'Struct', 'Trait', 'Enum', 'Route', 'Macro') AND file_path != '' ORDER BY file_path ASC LIMIT 60"
      ).all(handle.project, ent);
      const hits = [];
      for (const r of rows) {
        const norm = String(r.file_path || '').replace(/\\/g, '/');
        if (fileSet.has(norm)) hits.push(norm);
      }
      if (hits.length === 0) continue;
      // Standard Aider RepoMap IDF: ln(1 + N / (df + 1)) — zero magic multiplier
      const idf = Math.log(1 + totalFiles / (hits.length + 1));
      for (const f of hits) {
        dfWeighted.set(f, (dfWeighted.get(f) || 0) + idf);
      }
    } catch {
      // Ignore schema differences on minimal synthetic test DBs
    }
  }
  return [...dfWeighted.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([file], i) => ({ file, rank: i + 1 }));
}

export function scoreSymbolSeeds(handle, query, files, opts = {}) {
  const totalFiles = files.length;
  if (!handle || totalFiles === 0) return { scores: new Map(), rawByFile: new Map(), ranked: [] };

  const signals = opts.signals || extractQuerySignals(query);
  if (signals.entityWhole.size === 0) {
    return { scores: new Map(), rawByFile: new Map(), ranked: [] };
  }

  const fileSet = new Set(files);
  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;

  // Strictly score exact AST symbol definitions so generic subwords do not double-vote across channels
  const exactRanks = queryExactSymbolRanks(handle, [...signals.entityWhole].slice(0, 24), fileSet, totalFiles);
  const rrfMap = new Map();
  for (const { file, rank } of exactRanks) {
    rrfMap.set(file, 1 / (CORMACK_RRF_K + rank));
  }
  if (rrfMap.size === 0) return { scores: new Map(), rawByFile: new Map(), ranked: [] };

  const unseenCore = [];
  const unseenAux = [];
  const seen = [];
  for (const [f, val] of rrfMap.entries()) {
    if (excludeSet && excludeSet.has(f)) seen.push([f, val]);
    else if (isSecondaryNonCoreFile(f, signals, opts)) unseenAux.push([f, val]);
    else unseenCore.push([f, val]);
  }
  unseenCore.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  unseenAux.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  seen.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const unseen = unseenCore.length > 0 && unseenAux.length > 0
    ? [...unseenCore, ...unseenAux.map(([f, v]) => [f, v * 0.25])]
    : (unseenCore.length > 0 ? unseenCore : unseenAux);

  const rawByFile = new Map();
  const scores = new Map();
  if (unseen.length > 0) {
    let sum = 0;
    for (const [, val] of unseen) sum += val;
    for (const [f, val] of unseen) {
      rawByFile.set(f, val);
      scores.set(f, val / sum);
    }
    for (let i = 0; i < seen.length; i++) {
      const [f] = seen[i];
      const eps = SEEN_EPSILON / (1 + i);
      rawByFile.set(f, eps);
      scores.set(f, eps);
    }
  } else {
    let sum = 0;
    for (const [, val] of seen) sum += val;
    for (const [f, val] of seen) {
      rawByFile.set(f, val);
      scores.set(f, val / sum);
    }
  }

  const ranked = [
    ...unseen.map(([file, raw]) => ({ file, score: scores.get(file) || 0, rawScore: raw, seen: false })),
    ...seen.map(([file]) => ({ file, score: scores.get(file) || 0, rawScore: rawByFile.get(file) || 0, seen: true }))
  ];
  return { scores, rawByFile, ranked };
}

export function scoreSeeds(projectRoot, query, opts = {}) {
  const handle = opts.handle !== undefined ? opts.handle : openCbmGraphHandle(projectRoot);
  const files = collectRankCandidateFiles(projectRoot, handle, opts);
  if (files.length === 0) return new Map();

  const signals = opts.signals || extractQuerySignals(query);
  const ftsByTerm = new Map();
  // Preserve explicit nodes_fts tie-order channel when projectRoot is null or synthetic fileHeaders are passed
  if (handle && opts.includeFts !== false && (!projectRoot || opts.fileHeaders)) {
    const fileSet = new Set(files);
    const ftsTerms = tokenizeRankQuery(query)
      .filter((t) => !t.isCjkGram)
      .slice(0, 24);
    for (const t of ftsTerms) {
      const ranks = queryFtsFileRanks(handle, t.term, fileSet, Boolean(opts.stableFtsTies), Boolean(opts.includeTests));
      if (ranks.size > 0) ftsByTerm.set(t.term, ranks);
    }
  }

  const bm25 = scoreBodyBm25(projectRoot, query, files, {
    signals,
    fileHeaders: opts.fileHeaders,
    excludeFiles: opts.excludeFiles,
    ftsByTerm: ftsByTerm.size > 0 ? ftsByTerm : null,
    handle,
    intent: opts.intent || 'explore',
    includeAux: Boolean(opts.includeAux),
    includeTests: Boolean(opts.includeTests)
  });
  if (bm25.scores.size === 0) return new Map();
  SEED_TERMS_MAP.set(bm25.scores, bm25.matchedTerms);
  SEED_META_MAP.set(bm25.scores, {
    maxRaw: bm25.maxRaw,
    rawByFile: bm25.rawByFile,
    termCount: bm25.termCount,
    ranked: bm25.ranked,
    functionsByFile: bm25.functionsByFile,
    idfByTerm: bm25.idfByTerm,
    structuredRanked: bm25.structuredRanked,
    signals: bm25.signals
  });
  return bm25.scores;
}
