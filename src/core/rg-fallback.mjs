// 超大仓或 CBM 不可用时的 ripgrep (rg) / 纯 Node 目录遍历秒级粗筛与 BM25 降级检索内核（<= 120 行）
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { CK_SKIP_DIRS } from './cockpit-cache.mjs';
import { isRankSourceFile, scoreSeeds, tokenizeRankQuery } from './cbm-rank-terms.mjs';

let RG_BIN_CACHE;

export function resolveRgBinary() {
  const envBin = process.env.COCKPIT_RG_BIN;
  if (envBin) {
    if (envBin === 'disabled') return null;
    return existsSync(envBin) ? envBin : null;
  }
  if (RG_BIN_CACHE !== undefined) return RG_BIN_CACHE;
  const probe = spawnSync('rg', ['--version'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
  RG_BIN_CACHE = !probe.error && probe.status === 0 ? 'rg' : null;
  return RG_BIN_CACHE;
}

function isRgFallbackDisabled(opts) {
  if (opts.rgBin === null) return true;
  return process.env.COCKPIT_RG_BIN === 'disabled';
}

function collectNodeWalkCandidates(projectRoot, includeTests, maxFiles) {
  const out = [];
  for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(projectRoot, abs).split(sep).join('/');
    if (!isRankSourceFile(rel, { includeTests })) continue;
    out.push(rel);
    if (out.length >= maxFiles) break;
  }
  return out.sort();
}

function collectRgCandidates(rgBin, projectRoot, terms, includeTests, opts) {
  const args = ['--files-with-matches', '--ignore-case', '--fixed-strings', '--no-messages', '--color', 'never'];
  for (const t of terms) args.push('-e', t.term);
  args.push('.');

  const res = spawnSync(rgBin, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 8000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true
  });
  if (res.error || (res.status !== 0 && res.status !== 1)) return null;

  const rawFiles = String(res.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(Boolean);
  return rawFiles
    .filter((f) => isRankSourceFile(f, { includeTests }))
    .slice(0, opts.maxCandidates ?? 600);
}

export function searchWithRgFallback(projectRoot, query, opts = {}) {
  if (!projectRoot || !existsSync(projectRoot)) return null;
  if (isRgFallbackDisabled(opts)) return null;

  const terms = tokenizeRankQuery(query).filter((t) => !t.isCjkGram).slice(0, 16);
  if (terms.length === 0) return { available: true, engine: 'none', files: [], seeds: new Map(), total: 0, topSlice: [] };

  const includeTests = Boolean(opts.includeTests);
  const rgBin = opts.rgBin !== undefined ? opts.rgBin : resolveRgBinary();
  let engine = 'node_walk';
  let candidates = null;

  if (rgBin) {
    candidates = collectRgCandidates(rgBin, projectRoot, terms, includeTests, opts);
    if (candidates !== null) engine = 'rg';
  }
  if (candidates === null) {
    candidates = collectNodeWalkCandidates(projectRoot, includeTests, opts.maxNodeWalkFiles ?? 4000);
    engine = 'node_walk';
  }
  if (candidates.length === 0) {
    return { available: true, engine, files: [], seeds: new Map(), total: 0, topSlice: [] };
  }

  const seeds = scoreSeeds(projectRoot, query, {
    handle: null,
    files: candidates,
    includeTests,
    excludeFiles: opts.excludeFiles,
    intent: opts.intent || 'explore'
  });
  const ranked = [...seeds.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([file, score]) => ({ file, score, zone: 'direct' }));

  const k = opts.k ?? 15;
  return {
    available: true,
    engine,
    files: candidates,
    seeds,
    total: ranked.length,
    topSlice: ranked.slice(0, k)
  };
}
