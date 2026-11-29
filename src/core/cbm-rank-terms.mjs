// 多语言任务查询切词、多路种子文件打分与 token 估算内核（L1 无头内核，<= 350 行）
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import { CK_SKIP_DIRS } from './cockpit-cache.mjs';

const RANK_SRC_EXT_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|py|go|rs|java|kt|rb|php|c|cpp|cc|h|hpp|cs|swift)$/i;
const RANK_EXCLUDE_RE = /(?:^|\/)(?:tests?|__tests__|spec|bench\/fixtures|归档|参考|设计|证据|node_modules|\.git|\.donegate|\.cockpit|\.dsh|\.stryker-tmp|reports|coverage)(?:\/|$)|-fixtures\.[a-z0-9]+$|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs)$/i;
const RANK_STOP_WORDS = new Set(['the', 'a', 'to', 'of', 'and', 'for', 'in', 'fix', 'feat', 'add', 'update', 'with', 'from']);
const SEED_TERMS_MAP = new WeakMap();
const SEED_META_MAP = new WeakMap();
const HEADER_CACHE = new Map();
const HEADER_CACHE_MAX = 512;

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
  for (const m of raw.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = m[0];
    pushTermWeight(termMap, run, 1.0, false);
    if (run.length >= 4) {
      for (let i = 0; i <= run.length - 2; i++) {
        pushTermWeight(termMap, run.slice(i, i + 2), 0.25, true);
      }
    }
  }
  const ascii = raw
    .replace(/[\u4e00-\u9fff]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  for (const part of ascii.split(/[^A-Za-z0-9]+/)) {
    const low = part.toLowerCase();
    if (low.length > 2 && !RANK_STOP_WORDS.has(low)) {
      pushTermWeight(termMap, low, 1.0, false);
    }
  }
  return [...termMap.values()];
}

function extractBlockDocHeader(lines, startIdx) {
  const first = lines[startIdx].trim();
  const isPy = first.startsWith('"""') || first.startsWith("'''");
  const delim = isPy ? first.slice(0, 3) : '*/';
  const head = (isPy ? first.slice(3) : first.replace(/^\/\*+\s*/, '')).replace(/\*+\/$/, '').trim();
  if (isPy && first.length > 3 && first.endsWith(delim)) return first.slice(3, -3).trim().toLowerCase();
  if (!isPy && first.includes('*/')) return head.toLowerCase();
  const out = head ? [head] : [];
  for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 10); i++) {
    const t = lines[i].trim();
    if (t.includes(delim)) {
      const pre = t.slice(0, t.indexOf(delim)).replace(/^\*\s?/, '').trim();
      if (pre) out.push(pre);
      break;
    }
    const clean = t.replace(/^\*\s?/, '').trim();
    if (clean) out.push(clean);
  }
  return out.slice(0, 5).join(' ').toLowerCase();
}

function extractHeaderComment(lines) {
  const out = [];
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const t = lines[i].trim();
    if (i === 0 && t.startsWith('#!')) continue;
    if (out.length === 0 && (t.startsWith('# -*-') || t.startsWith('# coding') || t === '')) continue;
    if (t.startsWith('//') || t.startsWith('#')) {
      out.push(t.replace(/^(?:\/\/+|#+)\s*/, ''));
      if (out.length >= 5) break;
    } else if (out.length === 0 && (t.startsWith('/*') || t.startsWith('"""') || t.startsWith("'''"))) {
      return extractBlockDocHeader(lines, i);
    } else {
      break;
    }
  }
  return out.join(' ').toLowerCase();
}

function readFileRankMeta(absPath) {
  let mtimeMs = 0;
  let size = 0;
  try {
    const st = statSync(absPath);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    return { header: '', body: '' };
  }
  const cached = HEADER_CACHE.get(absPath);
  if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached;
  let header = '';
  let body = '';
  try {
    const raw = readFileSync(absPath, 'utf8');
    header = extractHeaderComment(raw.split(/\r?\n/));
    body = raw.toLowerCase();
  } catch {
    header = '';
    body = '';
  }
  if (!HEADER_CACHE.has(absPath) && HEADER_CACHE.size >= HEADER_CACHE_MAX) {
    const oldest = HEADER_CACHE.keys().next().value;
    if (oldest !== undefined) HEADER_CACHE.delete(oldest);
  }
  const entry = { mtimeMs, size, header, body };
  HEADER_CACHE.set(absPath, entry);
  return entry;
}

function collectRankCandidateFiles(projectRoot, handle, opts) {
  const filterFn = (f) => isRankSourceFile(f, { includeTests: Boolean(opts.includeTests) });
  if (Array.isArray(opts.files)) {
    return opts.files.map((f) => String(f).replace(/\\/g, '/')).filter(filterFn);
  }
  if (handle) {
    const rows = handle.db.prepare(
      "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
    ).all(handle.project);
    return rows.map((r) => String(r.file_path).replace(/\\/g, '/')).filter(filterFn);
  }
  if (!projectRoot || !existsSync(projectRoot)) return [];
  const out = [];
  for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(projectRoot, abs).split(sep).join('/');
    if (filterFn(rel)) out.push(rel);
  }
  return out.sort();
}

function resolveFileRankMeta(projectRoot, file, fileHeaders) {
  if (fileHeaders instanceof Map && fileHeaders.has(file)) {
    return { header: String(fileHeaders.get(file) || '').toLowerCase(), body: '' };
  }
  if (fileHeaders && typeof fileHeaders === 'object' && Object.hasOwn(fileHeaders, file)) {
    return { header: String(fileHeaders[file] || '').toLowerCase(), body: '' };
  }
  return projectRoot ? readFileRankMeta(join(projectRoot, file)) : { header: '', body: '' };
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

function countTermOccurrences(haystack, needle, cap = 64) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let pos = 0;
  while (count < cap) {
    const found = haystack.indexOf(needle, pos);
    if (found < 0) break;
    count++;
    pos = found + needle.length;
  }
  return count;
}

function resolveBodyHitWeight(term, isCjkGram) {
  if (isCjkGram) return 0;
  return /^[a-z0-9_]+$/.test(term) ? 1.5 : 0.9;
}

function collectSingleTermHits(metaList, avgBodyLen, ftsRanks, { term, isCjkGram }) {
  const bodyW = resolveBodyHitWeight(term, isCjkGram);
  const k1 = 1.5;
  const b = 0.75;
  const hits = [];
  for (const m of metaList) {
    let s = (ftsRanks.get(m.file) || 0) * 1.8;
    if (m.header.includes(term)) s += 2.0;
    if (m.lowerPath.includes(term)) s += 2.4;
    if (bodyW > 0 && m.body) {
      const tf = countTermOccurrences(m.body, term);
      if (tf > 0) {
        const normTf = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (m.bodyLen / avgBodyLen)));
        s += bodyW * normTf;
      }
    }
    if (s > 0) hits.push({ file: m.file, s });
  }
  return hits;
}

function normalizeSeedScores(rawScore, matchedTerms, termCount, excludeSet) {
  const out = new Map();
  const rawByFile = new Map();
  let sum = 0;
  let maxRaw = 0;
  for (const [file, base] of rawScore) {
    const nTerms = (matchedTerms.get(file) || []).length || 1;
    const coverage = 1 + 0.35 * Math.log1p(nTerms);
    const seenFactor = excludeSet && excludeSet.has(file) ? 0.15 : 1.0;
    const boosted = base * coverage * seenFactor;
    if (boosted > maxRaw) maxRaw = boosted;
    rawByFile.set(file, boosted);
    out.set(file, boosted);
    sum += boosted;
  }
  if (sum <= 0) return new Map();
  for (const [file, val] of out) out.set(file, val / sum);
  SEED_TERMS_MAP.set(out, matchedTerms);
  SEED_META_MAP.set(out, { maxRaw, rawByFile, termCount });
  return out;
}

export function scoreSeeds(projectRoot, query, opts = {}) {
  const terms = tokenizeRankQuery(query);
  if (terms.length === 0) return new Map();
  const handle = opts.handle !== undefined ? opts.handle : openCbmGraphHandle(projectRoot);
  const files = collectRankCandidateFiles(projectRoot, handle, opts);
  const totalFiles = files.length;
  if (totalFiles === 0) return new Map();

  const fileSet = new Set(files);
  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;
  const metaList = files.map((file) => {
    const { header, body } = resolveFileRankMeta(projectRoot, file, opts.fileHeaders);
    return { file, lowerPath: file.toLowerCase(), header, body, bodyLen: Math.max(1, body.length) };
  });
  const bodyLenSum = metaList.reduce((acc, m) => acc + m.bodyLen, 0);
  const avgBodyLen = Math.max(1, bodyLenSum / metaList.length);
  const rawScore = new Map();
  const matchedTerms = new Map();

  for (const termObj of terms) {
    const ftsRanks = queryFtsFileRanks(handle, termObj.term, fileSet, opts.stableFtsTies, Boolean(opts.includeTests));
    const hits = collectSingleTermHits(metaList, avgBodyLen, ftsRanks, termObj);
    if (hits.length === 0) continue;
    const idf = Math.log(1 + (totalFiles - hits.length + 0.5) / (hits.length + 0.5));
    for (const h of hits) {
      rawScore.set(h.file, (rawScore.get(h.file) || 0) + h.s * idf * termObj.weight);
      const list = matchedTerms.get(h.file) || [];
      list.push(termObj.term);
      matchedTerms.set(h.file, list);
    }
  }
  return normalizeSeedScores(rawScore, matchedTerms, terms.length, excludeSet);
}
