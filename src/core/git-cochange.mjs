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
