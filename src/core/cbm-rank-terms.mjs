// 多语言任务查询切词、双粒 BM25 种子与符号打分内核（L1 无头内核，<= 260 行）
import { existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import { CK_SKIP_DIRS } from './cockpit-cache.mjs';
import {
  BODY_STOP_WORDS,
  extractQuerySignals,
  scoreBodyBm25,
  tokenizeDualText
} from './body-bm25.mjs';

const RANK_SRC_EXT_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|py|pyi|go|rs|java|kt|rb|php|c|cpp|cc|h|hpp|cs|swift|scala)$/i;
const RANK_EXCLUDE_RE = /(?:^|\/)(?:tests?|__tests__|spec|bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage)(?:\/|$)|-fixtures\.[a-z0-9]+$|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs)$/i;
const SEED_TERMS_MAP = new WeakMap();
const SEED_META_MAP = new WeakMap();

export function isRankSourceFile(relPath, { includeTests = false } = {}) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || !RANK_SRC_EXT_RE.test(norm)) return false;
  if (includeTests) {
    return !/(?:^|\/)(?:bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage)(?:\/|$)/i.test(norm);
  }
  return !RANK_EXCLUDE_RE.test(norm);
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

function pushTermWeight(termMap, term, weight, isCjkGram) {
  const prev = termMap.get(term);
  if (prev === undefined || weight > prev.weight) {
    termMap.set(term, { term, weight, isCjkGram });
  }
}

export function tokenizeRankQuery(query) {
  const raw = String(query || '');
  const termMap = new Map();
  for (const item of tokenizeDualText(raw, { includeCjkGrams: true, keepMeta: true })) {
    if (BODY_STOP_WORDS.has(item.term)) continue;
    if (item.term.charCodeAt(0) <= 127 && item.term.length <= 2 && !item.isCompound) continue;
    const w = item.isCjkGram ? 0.25 : (item.isCompound ? 1.35 : 1.0);
    pushTermWeight(termMap, item.term, w, item.isCjkGram);
  }
  return [...termMap.values()];
}

export function collectRankCandidateFiles(projectRoot, handle, opts = {}) {
  const filterFn = (f) => isRankSourceFile(f, { includeTests: Boolean(opts.includeTests) });
  if (Array.isArray(opts.files)) {
    return opts.files.map((f) => String(f).replace(/\\/g, '/')).filter(filterFn);
  }
  if (handle) {
    const rows = handle.db.prepare(
      "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
    ).all(handle.project);
    const indexed = rows.map((r) => String(r.file_path).replace(/\\/g, '/')).filter(filterFn);
    if (indexed.length > 0) return indexed;
  }
  if (!projectRoot || !existsSync(projectRoot)) return [];
  const out = [];
  for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(projectRoot, abs).split(sep).join('/');
    if (filterFn(rel)) out.push(rel);
  }
  return out.sort();
}

function queryFtsFileRanks(handle, term, fileSet, stableTies, includeTests) {
  const ranks = new Map();
  if (!handle) return ranks;
  const ftsTerm = `"${term.replace(/"/g, '')}"`;
  let rows = [];
  try {
    // SQLite row IDs can follow index creation order. Equal scores need a stable file key.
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
    ranks.set(norm, 1 / (1 + idx));
    idx++;
  }
  return ranks;
}

function queryExactSymbolFiles(handle, lowerName, fileSet) {
  const hits = [];
  if (!handle || !lowerName) return hits;
  try {
    const rows = handle.db.prepare(
      "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND lower(name) = ? AND label IN ('Function', 'Method', 'Class', 'Interface', 'Type', 'Struct') AND file_path != '' ORDER BY file_path ASC LIMIT 40"
    ).all(handle.project, lowerName);
    for (const r of rows) {
      const norm = String(r.file_path || '').replace(/\\/g, '/');
      if (fileSet.has(norm)) hits.push(norm);
    }
  } catch { /* ignore schema differences on minimal test DBs */ }
  return hits;
}

export function scoreSymbolSeeds(handle, query, files, opts = {}) {
  const totalFiles = files.length;
  if (!handle || totalFiles === 0) return { scores: new Map(), rawByFile: new Map(), ranked: [] };

  const signals = opts.signals || extractQuerySignals(query);
  const terms = tokenizeRankQuery(query)
    .filter((t) => !t.isCjkGram)
    .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term))
    .slice(0, 18);
  if (terms.length === 0 && signals.entityWhole.size === 0) {
    return { scores: new Map(), rawByFile: new Map(), ranked: [] };
  }

  const fileSet = new Set(files);
  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;
  const rawScore = new Map();

  for (const ent of [...signals.entityWhole].slice(0, 20)) {
    const exactFiles = queryExactSymbolFiles(handle, ent, fileSet);
    if (exactFiles.length === 0) continue;
    const idf = Math.log(1 + (totalFiles - exactFiles.length + 0.5) / (exactFiles.length + 0.5));
    for (const f of exactFiles) rawScore.set(f, (rawScore.get(f) || 0) + 3.6 * idf);
  }

  for (const t of terms) {
    const ftsRanks = queryFtsFileRanks(handle, t.term, fileSet, Boolean(opts.stableFtsTies), Boolean(opts.includeTests));
    if (ftsRanks.size === 0) continue;
    const idf = Math.log(1 + (totalFiles - ftsRanks.size + 0.5) / (ftsRanks.size + 0.5));
    for (const [f, r] of ftsRanks) {
      rawScore.set(f, (rawScore.get(f) || 0) + r * 1.8 * idf * t.weight);
    }
  }

  const rawByFile = new Map();
  const scores = new Map();
  let sum = 0;
  for (const [f, base] of rawScore) {
    const val = base * (excludeSet && excludeSet.has(f) ? 0.15 : 1.0);
    if (val <= 0) continue;
    rawByFile.set(f, val);
    scores.set(f, val);
    sum += val;
  }
  if (sum <= 0) return { scores: new Map(), rawByFile: new Map(), ranked: [] };
  for (const [f, val] of scores) scores.set(f, val / sum);
  const ranked = [...scores.entries()]
    .map(([file, score]) => ({ file, score, rawScore: rawByFile.get(file) || 0 }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return { scores, rawByFile, ranked };
}

export function scoreSeeds(projectRoot, query, opts = {}) {
  const handle = opts.handle !== undefined ? opts.handle : openCbmGraphHandle(projectRoot);
  const files = collectRankCandidateFiles(projectRoot, handle, opts);
  if (files.length === 0) return new Map();

  const signals = opts.signals || extractQuerySignals(query);
  const ftsByTerm = new Map();
  if (handle && opts.includeFts !== false) {
    const fileSet = new Set(files);
    const ftsTerms = tokenizeRankQuery(query)
      .filter((t) => !t.isCjkGram)
      .sort((a, b) => b.weight - a.weight || a.term.localeCompare(b.term))
      .slice(0, 18);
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
    intent: opts.intent || 'explore'
  });
  if (bm25.scores.size === 0) return new Map();
  SEED_TERMS_MAP.set(bm25.scores, bm25.matchedTerms);
  SEED_META_MAP.set(bm25.scores, {
    maxRaw: bm25.maxRaw,
    rawByFile: bm25.rawByFile,
    termCount: bm25.termCount,
    ranked: bm25.ranked,
    signals: bm25.signals
  });
  return bm25.scores;
}
