// Fast ripgrep (rg) / pure-Node fallback candidate prefilter + SQLite FTS5 BM25 ranking when CBM is unavailable
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { CK_SKIP_DIRS } from './cockpit-cache.mjs';
import { extractQuerySignals } from './body-bm25.mjs';
import { getSeedMeta, isRankConfigOrDocFile, isRankSourceFile, scoreSeeds, tokenizeRankQuery } from './cbm-rank-terms.mjs';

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

function isEligibleFallbackFile(projectRoot, rel, includeTests) {
  return isRankSourceFile(rel, { includeTests })
    || isRankConfigOrDocFile(rel, { includeTests, projectRoot });
}

function collectNodeWalkCandidates(projectRoot, includeTests, maxFiles) {
  const out = [];
  for (const abs of walk(projectRoot, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(projectRoot, abs).split(sep).join('/');
    if (!isEligibleFallbackFile(projectRoot, rel, includeTests)) continue;
    out.push(rel);
    if (out.length >= maxFiles) break;
  }
  return out.sort();
}

function collectRgCandidates(rgBin, projectRoot, terms, signals, includeTests, opts) {
  const patterns = new Set(terms.map((t) => t.term));
  for (const base of signals.basenames || []) {
    const dot = base.lastIndexOf('.');
    if (dot > 2) patterns.add(base.slice(0, dot));
  }
  for (const sym of signals.stackSymbols || []) {
    if (sym.length >= 3) patterns.add(sym);
  }
  if (patterns.size === 0) return null;

  const args = ['--files-with-matches', '--ignore-case', '--fixed-strings', '--no-messages', '--color', 'never'];
  for (const pat of [...patterns].slice(0, 24)) args.push('-e', pat);
  args.push('.');

  const res = spawnSync(rgBin, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 8000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true
  });
  if (res.error || (res.status !== 0 && res.status !== 1)) return null;

  const rawSet = new Set(
    String(res.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter(Boolean)
  );
  // Ensure explicitly mentioned relative paths that exist in the repo are included even if body has zero term matches
  for (const rel of [...(signals.explicitPaths || []), ...(signals.stackFiles || [])]) {
    if (existsSync(`${projectRoot}/${rel}`)) rawSet.add(rel);
  }

  return [...rawSet]
    .filter((f) => isEligibleFallbackFile(projectRoot, f, includeTests))
    .sort()
    .slice(0, opts.maxCandidates ?? 600);
}

export function searchWithRgFallback(projectRoot, query, opts = {}) {
  if (!projectRoot || !existsSync(projectRoot)) return null;
  if (isRgFallbackDisabled(opts)) return null;

  const signals = opts.signals || extractQuerySignals(query);
  const terms = tokenizeRankQuery(query).filter((t) => !t.isCjkGram).slice(0, 24);
  const hasPathSignal = signals.explicitPaths.length > 0 || signals.stackFiles.length > 0 || signals.basenames.length > 0;
  if (terms.length === 0 && !hasPathSignal) {
    return { available: true, engine: 'none', files: [], seeds: new Map(), total: 0, topSlice: [] };
  }

  const includeTests = Boolean(opts.includeTests);
  const rgBin = opts.rgBin !== undefined ? opts.rgBin : resolveRgBinary();
  let engine = 'node_walk';
  let candidates = null;

  if (rgBin && terms.length > 0) {
    candidates = collectRgCandidates(rgBin, projectRoot, terms, signals, includeTests, opts);
    if (candidates !== null) engine = 'rg';
  }
  if (candidates === null || (candidates.length === 0 && hasPathSignal)) {
    candidates = collectNodeWalkCandidates(projectRoot, includeTests, opts.maxNodeWalkFiles ?? 4000);
    if (!rgBin) engine = 'node_walk';
  }
  if (candidates.length === 0) {
    return { available: true, engine, files: [], seeds: new Map(), total: 0, topSlice: [] };
  }

  const seeds = scoreSeeds(projectRoot, query, {
    handle: null,
    files: candidates,
    signals,
    includeTests,
    excludeFiles: opts.excludeFiles,
    intent: opts.intent || 'explore'
  });
  const meta = getSeedMeta(seeds);
  const ranked = (meta?.ranked || [...seeds.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([file, score]) => ({ file, score })))
    .map((item) => ({ file: item.file, score: item.score, zone: 'direct', seen: Boolean(item.seen) }));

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
