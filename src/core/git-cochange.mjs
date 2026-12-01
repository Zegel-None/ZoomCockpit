// Lightweight Git evolutionary co-change graph extractor (Locus ASE 2016 / AmaLgam / repo2graph, zero external deps)
// Safely no-ops in 0ms when `.git` is absent (e.g. extracted benchmark tarballs) and caches by HEAD stamp.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const COCHANGE_CACHE = new Map();
const COCHANGE_CACHE_MAX = 12;
const MAX_COMMITS = 240;
const MAX_FILES_PER_COMMIT = 24;
const MIN_CO_COUNT = 2;
const MIN_OCHIAI = 0.25;
const MAX_PARTNERS_PER_FILE = 8;

function readGitHeadStamp(projectRoot) {
  const gitPath = join(projectRoot, '.git');
  try {
    const st = statSync(gitPath);
    if (st.isDirectory()) {
      const headSt = statSync(join(gitPath, 'HEAD'));
      let idxMtime = 0;
      try {
        idxMtime = statSync(join(gitPath, 'index')).mtimeMs;
      } catch { /* bare or indexless */ }
      return `${headSt.mtimeMs}:${idxMtime}`;
    }
    return `file:${st.mtimeMs}`;
  } catch {
    return null;
  }
}

/**
 * Extracts strong evolutionary co-change edges (`{ u, v, coCount, ochiai }`) from recent Git commit history.
 * Skips mega-commits (>24 candidate files) so formatting/license sweeps never create hub noise.
 */
export function extractGitCochangeEdges(projectRoot, files, fileIdxMap, { timeoutMs = 1200 } = {}) {
  if (!projectRoot || !Array.isArray(files) || files.length < 4 || !fileIdxMap) return [];
  if (String(process.env.COCKPIT_GIT_COCHANGE || '').toLowerCase() === 'disabled') return [];
  if (!existsSync(join(projectRoot, '.git'))) return [];

  const headStamp = readGitHeadStamp(projectRoot);
  if (!headStamp) return [];

  const cacheKey = `${projectRoot}|${headStamp}|${files.length}|${files[0]}`;
  const cached = COCHANGE_CACHE.get(cacheKey);
  if (cached) return cached;

  const res = spawnSync(
    'git',
    ['-C', projectRoot, 'log', '-n', String(MAX_COMMITS), '--no-merges', '--name-only', '--pretty=format:__ZC_COMMIT__'],
    {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    }
  );
  if (res.error || res.status !== 0 || !res.stdout) {
    COCHANGE_CACHE.set(cacheKey, []);
    return [];
  }

  const fileCommitCounts = new Int32Array(files.length);
  const pairCounts = new Map();
  let curIndices = [];
  const seenInCommit = new Set();

  const flushCommit = () => {
    if (curIndices.length >= 2 && curIndices.length <= MAX_FILES_PER_COMMIT) {
      curIndices.sort((a, b) => a - b);
      for (let i = 0; i < curIndices.length; i++) {
        const u = curIndices[i];
        fileCommitCounts[u]++;
        for (let j = i + 1; j < curIndices.length; j++) {
          const v = curIndices[j];
          const key = `${u}:${v}`;
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }
    }
    curIndices = [];
    seenInCommit.clear();
  };

  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === '__ZC_COMMIT__') {
      flushCommit();
      continue;
    }
    const norm = line.replace(/\\/g, '/').replace(/^\.\//, '');
    const idx = fileIdxMap.get(norm);
    if (idx !== undefined && !seenInCommit.has(idx)) {
      seenInCommit.add(idx);
      curIndices.push(idx);
    }
  }
  flushCommit();

  const candidatesByNode = new Map();
  const pushNodeCand = (u, entry) => {
    let arr = candidatesByNode.get(u);
    if (!arr) {
      arr = [];
      candidatesByNode.set(u, arr);
    }
    arr.push(entry);
  };

  for (const [key, coCount] of pairCounts.entries()) {
    if (coCount < MIN_CO_COUNT) continue;
    const sepPos = key.indexOf(':');
    const u = Number(key.slice(0, sepPos));
    const v = Number(key.slice(sepPos + 1));
    const denom = Math.sqrt(Math.max(1, fileCommitCounts[u] * fileCommitCounts[v]));
    const ochiai = coCount / denom;
    if (ochiai < MIN_OCHIAI) continue;
    const edge = { u, v, coCount, ochiai: Number(ochiai.toFixed(4)) };
    pushNodeCand(u, edge);
    pushNodeCand(v, edge);
  }

  const keptPairs = new Map();
  for (const list of candidatesByNode.values()) {
    list.sort((a, b) => b.ochiai - a.ochiai || b.coCount - a.coCount);
    for (let i = 0; i < Math.min(list.length, MAX_PARTNERS_PER_FILE); i++) {
      const e = list[i];
      keptPairs.set(`${e.u}:${e.v}`, e);
    }
  }

  const edges = [...keptPairs.values()];
  if (COCHANGE_CACHE.size >= COCHANGE_CACHE_MAX) {
    const oldest = COCHANGE_CACHE.keys().next().value;
    if (oldest !== undefined) COCHANGE_CACHE.delete(oldest);
  }
  COCHANGE_CACHE.set(cacheKey, edges);
  return edges;
}

const COMMIT_LOG_CACHE = new Map();
const COMMIT_LOG_CACHE_MAX = 12;

function loadRecentCommitLog(projectRoot, { maxCommits = 200, timeoutMs = 1000 } = {}) {
  if (!projectRoot || !existsSync(join(projectRoot, '.git'))) return [];
  const headStamp = readGitHeadStamp(projectRoot);
  if (!headStamp) return [];
  const cacheKey = `${projectRoot}|${headStamp}|${maxCommits}`;
  const cached = COMMIT_LOG_CACHE.get(cacheKey);
  if (cached) return cached;

  const res = spawnSync(
    'git',
    ['-C', projectRoot, 'log', '-n', String(maxCommits), '--no-merges', '--name-only', '--pretty=format:__ZC_MSG__%s'],
    { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }
  );
  if (res.error || res.status !== 0 || !res.stdout) {
    COMMIT_LOG_CACHE.set(cacheKey, []);
    return [];
  }

  const commits = [];
  let cur = null;
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('__ZC_MSG__')) {
      if (cur && cur.files.length > 0 && cur.files.length <= MAX_FILES_PER_COMMIT) commits.push(cur);
      const subject = line.slice('__ZC_MSG__'.length).toLowerCase();
      cur = { subject, tokens: new Set(subject.split(/[^a-z0-9_\u4e00-\u9fff]+/).filter((t) => t.length >= 3)), files: [] };
      continue;
    }
    if (cur) cur.files.push(line.replace(/\\/g, '/').replace(/^\.\//, ''));
  }
  if (cur && cur.files.length > 0 && cur.files.length <= MAX_FILES_PER_COMMIT) commits.push(cur);

  if (COMMIT_LOG_CACHE.size >= COMMIT_LOG_CACHE_MAX) {
    const oldest = COMMIT_LOG_CACHE.keys().next().value;
    if (oldest !== undefined) COMMIT_LOG_CACHE.delete(oldest);
  }
  COMMIT_LOG_CACHE.set(cacheKey, commits);
  return commits;
}

/**
 * Lightweight zero-model Git commit-message lexical channel:
 * Matches discriminative query terms against recent commit subjects to associate natural-language
 * issue vocabulary and config/non-code files with files historically modified for that topic.
 */
export function scoreGitCommitHistoryChannel(projectRoot, queryTerms, files, { maxCommits = 200, timeoutMs = 1000, limit = 10 } = {}) {
  if (!projectRoot || !Array.isArray(files) || files.length === 0 || !Array.isArray(queryTerms) || queryTerms.length === 0) return [];
  if (String(process.env.COCKPIT_GIT_COCHANGE || '').toLowerCase() === 'disabled') return [];
  const commits = loadRecentCommitLog(projectRoot, { maxCommits, timeoutMs });
  if (commits.length === 0) return [];

  const fileSet = new Set(files);
  const terms = [...new Set(
    queryTerms
      .map((t) => String(typeof t === 'string' ? t : t?.term || '').trim().toLowerCase())
      .filter((t) => t.length >= 3)
  )].slice(0, 24);
  if (terms.length === 0) return [];

  const termDf = new Map();
  for (const c of commits) {
    for (const t of terms) {
      if (c.tokens.has(t) || (t.length >= 4 && c.subject.includes(t))) {
        termDf.set(t, (termDf.get(t) || 0) + 1);
      }
    }
  }
  const activeTerms = terms.filter((t) => {
    const df = termDf.get(t) || 0;
    return df > 0 && df <= Math.max(4, commits.length * 0.45);
  });
  if (activeTerms.length === 0) return [];

  const fileScores = new Map();
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    let hitWeight = 0;
    let matchedCount = 0;
    for (const t of activeTerms) {
      if (c.tokens.has(t) || (t.length >= 4 && c.subject.includes(t))) {
        matchedCount++;
        hitWeight += Math.log(1 + commits.length / ((termDf.get(t) || 0) + 1));
      }
    }
    if (matchedCount === 0) continue;
    // Require >=2 term hits when query has >=2 active terms to keep noise minimal
    if (activeTerms.length >= 2 && matchedCount < 2 && hitWeight < 2.2) continue;
    const recency = 1 / (1 + i * 0.03);
    const perFile = (hitWeight * recency) / Math.sqrt(c.files.length);
    for (const f of c.files) {
      if (fileSet.has(f)) fileScores.set(f, (fileScores.get(f) || 0) + perFile);
    }
  }

  return [...fileScores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([file, score]) => ({ file, score: Number(score.toFixed(6)), rawScore: score }));
}

/**
 * Detects modified, added, or untracked workspace files via read-only `git status --porcelain`.
 * Used for automatic post-compaction focus recovery (`brief --focus auto`) and `impact --diff`.
 */
export function detectGitDirtyFiles(projectRoot, { timeoutMs = 800, includeUntracked = true } = {}) {
  if (!projectRoot || !existsSync(join(projectRoot, '.git'))) return [];
  const res = spawnSync('git', ['-C', projectRoot, 'status', '--porcelain=v1', '-uall'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true
  });
  if (res.error || res.status !== 0 || !res.stdout) return [];
  const out = [];
  const seen = new Set();
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const xy = rawLine.slice(0, 2);
    if (!includeUntracked && xy === '??') continue;
    if (xy.includes('D') && !xy.includes('R')) continue;
    let rel = rawLine.slice(3).trim();
    const renameIdx = rel.lastIndexOf(' -> ');
    if (renameIdx >= 0) rel = rel.slice(renameIdx + 4).trim();
    if (rel.startsWith('"') && rel.endsWith('"')) rel = rel.slice(1, -1);
    rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel || seen.has(rel)) continue;
    if (existsSync(join(projectRoot, rel))) {
      seen.add(rel);
      out.push(rel);
    }
  }
  return out;
}

const REMOVED_EXPORT_PATTERNS = [
  /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\s*\*?\s*|(?:abstract\s+)?class\s+|(?:const|let|var|type|interface|enum)\s+)([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/,
  /^\s*(?:func(?:\s*\([^)]+\))?|type)\s+([A-Z][A-Za-z0-9_]*)\b/,
  /^\s*pub(?:\([^)]+\))?\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+([A-Za-z][A-Za-z0-9_]*)\b/
];

/**
 * Inspects git diff (HEAD or baseRef, falling back to working-tree diff) to return:
 * - `changedFiles`: list of modified/added existing files
 * - `removedDecls`: exported symbol declarations present on `-` lines in the diff (for residual/signature audit)
 */
export function collectGitDiffChanges(projectRoot, { baseRef = '', timeoutMs = 1500 } = {}) {
  const empty = { isGitRepo: false, baseRef: baseRef || 'HEAD', changedFiles: [], removedDecls: [] };
  if (!projectRoot || !existsSync(join(projectRoot, '.git'))) return empty;

  const dirtyFiles = detectGitDirtyFiles(projectRoot, { timeoutMs: Math.min(800, timeoutMs) });
  const diffArgs = baseRef
    ? ['-C', projectRoot, 'diff', '-U0', baseRef]
    : ['-C', projectRoot, 'diff', '-U0', 'HEAD'];
  let res = spawnSync('git', diffArgs, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  // Handle initial-commit-less repo where `HEAD` does not exist yet
  if ((res.error || res.status !== 0) && !baseRef) {
    res = spawnSync('git', ['-C', projectRoot, 'diff', '-U0'], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
  }

  const changedSet = new Set(dirtyFiles);
  const removedDecls = [];
  const seenDecl = new Set();
  if (!res.error && res.status === 0 && res.stdout) {
    let curFile = '';
    for (const line of res.stdout.split(/\r?\n/)) {
      if (line.startsWith('+++ b/')) {
        curFile = line.slice(6).trim().replace(/\\/g, '/');
        if (curFile && curFile !== '/dev/null' && existsSync(join(projectRoot, curFile))) {
          changedSet.add(curFile);
        }
        continue;
      }
      if (!curFile || !line.startsWith('-') || line.startsWith('---')) continue;
      const body = line.slice(1);
      for (const re of REMOVED_EXPORT_PATTERNS) {
        const m = body.match(re);
        if (m && m[1]) {
          const sym = m[1];
          const key = `${curFile}::${sym}`;
          if (!seenDecl.has(key)) {
            seenDecl.add(key);
            removedDecls.push({ file: curFile, symbol: sym, removedLine: body.trim().slice(0, 140) });
          }
          break;
        }
      }
    }
  }

  return {
    isGitRepo: true,
    baseRef: baseRef || 'HEAD',
    changedFiles: [...changedSet].sort(),
    removedDecls
  };
}

