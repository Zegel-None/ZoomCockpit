// TypeScript / JavaScript Monorepo Alias, Workspace Package, and Barrel Re-Export Graph Resolver (L1 pure core)
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const TS_EXT_CANDIDATES = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const BARREL_BASENAME_RE = /(?:^|\/)index\.(?:[cm]?[jt]sx?)$/i;
const MAX_HEAD_BYTES = 16384;
const MONO_CACHE = new Map();
const MONO_CACHE_MAX = 8;

function readUtf8Head(absPath, maxBytes = MAX_HEAD_BYTES) {
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size <= 0) return '';
    if (st.size <= maxBytes) return readFileSync(absPath, 'utf8');
    const fd = openSync(absPath, 'r');
    try {
      const buf = Buffer.allocUnsafe(maxBytes);
      const n = readSync(fd, buf, 0, maxBytes, 0);
      return buf.subarray(0, n).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

/**
 * Strips // and block comments outside string literals + trailing commas so tsconfig JSONC parses cleanly.
 */
export function parseJsoncSafe(raw) {
  if (!raw) return null;
  let out = '';
  let inStr = false;
  let quote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < raw.length) {
        out += raw[++i];
      } else if (ch === quote) {
        inStr = false;
      }
      continue;
    }
    if (ch === '"' || ch === '\'') {
      inStr = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  const noTrailingCommas = out.replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(noTrailingCommas);
  } catch {
    return null;
  }
}

function collectTsconfigAliases(projectRoot) {
  const aliases = [];
  const configNames = ['tsconfig.json', 'tsconfig.base.json', 'jsconfig.json', 'src/tsconfig.json'];
  for (const relCfg of configNames) {
    const absCfg = join(projectRoot, relCfg);
    if (!existsSync(absCfg)) continue;
    const cfg = parseJsoncSafe(readUtf8Head(absCfg, 65536));
    const co = cfg?.compilerOptions;
    if (!co) continue;
    const cfgDir = dirname(relCfg).replace(/\\/g, '/');
    const baseDir = posix.normalize(posix.join(cfgDir === '.' ? '' : cfgDir, co.baseUrl || '.')).replace(/^\.\//, '');

    if (co.paths && typeof co.paths === 'object') {
      for (const [pattern, targets] of Object.entries(co.paths)) {
        if (!Array.isArray(targets) || targets.length === 0) continue;
        const starIdx = pattern.indexOf('*');
        const prefix = starIdx >= 0 ? pattern.slice(0, starIdx) : pattern;
        const hasWildcard = starIdx >= 0;
        const mappedTargets = targets
          .filter((t) => typeof t === 'string')
          .map((t) => {
            const cleanT = t.replace(/\*.*$/, '');
            return posix.normalize(posix.join(baseDir === '.' ? '' : baseDir, cleanT)).replace(/^\.\//, '');
          });
        if (mappedTargets.length > 0) {
          aliases.push({ prefix, hasWildcard, targets: mappedTargets });
        }
      }
    }
    if (co.baseUrl) {
      aliases.push({ prefix: '', hasWildcard: true, targets: [baseDir === '.' ? '' : baseDir], isBaseUrlFallback: true });
    }
  }
  return aliases;
}

function collectWorkspacePackages(projectRoot) {
  const pkgMap = new Map();
  const containerDirs = ['packages', 'apps', 'libs', 'modules', 'extensions'];
  for (const container of containerDirs) {
    const absContainer = join(projectRoot, container);
    if (!existsSync(absContainer)) continue;
    let entries = [];
    try {
      entries = readdirSync(absContainer, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const pkgJsonAbs = join(absContainer, ent.name, 'package.json');
      if (!existsSync(pkgJsonAbs)) continue;
      const pkg = parseJsoncSafe(readUtf8Head(pkgJsonAbs, 16384));
      if (!pkg?.name || typeof pkg.name !== 'string') continue;
      const pkgRelDir = `${container}/${ent.name}`;
      const entryHints = [
        typeof pkg.source === 'string' ? pkg.source : null,
        typeof pkg.module === 'string' ? pkg.module : null,
        typeof pkg.main === 'string' ? pkg.main : null,
        'src/index.ts',
        'src/index.tsx',
        'src/index.js',
        'index.ts',
        'index.js'
      ].filter(Boolean).map((h) => posix.normalize(`${pkgRelDir}/${h.replace(/^\.\//, '')}`));
      pkgMap.set(pkg.name, { pkgRelDir, entryHints });
    }
  }
  return pkgMap;
}

function resolveCandidateFileIdx(rawTarget, fileIdxMap, noExtMap) {
  const clean = posix.normalize(rawTarget).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean) return -1;
  if (fileIdxMap.has(clean)) return fileIdxMap.get(clean);
  if (noExtMap.has(clean)) return noExtMap.get(clean);
  for (const ext of TS_EXT_CANDIDATES) {
    if (fileIdxMap.has(`${clean}${ext}`)) return fileIdxMap.get(`${clean}${ext}`);
    if (fileIdxMap.has(`${clean}/index${ext}`)) return fileIdxMap.get(`${clean}/index${ext}`);
  }
  return -1;
}

function resolveSpecToFileIdx(fromFile, spec, ctx) {
  const { fileIdxMap, noExtMap, workspacePkgs, aliases } = ctx;
  if (!spec || spec.startsWith('node:') || spec.startsWith('http:') || spec.startsWith('https:')) return -1;

  if (spec.startsWith('.')) {
    const fromDir = dirname(fromFile).replace(/\\/g, '/');
    const joined = posix.join(fromDir === '.' ? '' : fromDir, spec);
    return resolveCandidateFileIdx(joined, fileIdxMap, noExtMap);
  }

  // 1. Exact or subpath match against monorepo workspace packages (e.g. `@mui/material` or `@mui/material/Autocomplete`)
  for (const [pkgName, info] of workspacePkgs.entries()) {
    if (spec === pkgName) {
      for (const hint of info.entryHints) {
        const idx = resolveCandidateFileIdx(hint, fileIdxMap, noExtMap);
        if (idx >= 0) return idx;
      }
    } else if (spec.startsWith(`${pkgName}/`)) {
      const sub = spec.slice(pkgName.length + 1);
      for (const prefix of [`${info.pkgRelDir}/src/${sub}`, `${info.pkgRelDir}/${sub}`]) {
        const idx = resolveCandidateFileIdx(prefix, fileIdxMap, noExtMap);
        if (idx >= 0) return idx;
      }
    }
  }

  // 2. tsconfig/jsconfig paths & baseUrl resolution (e.g. `vs/base/common/uri`, `@/components/Button`)
  for (const rule of aliases) {
    if (rule.isBaseUrlFallback) {
      if (!spec.includes('/')) continue;
      const base = rule.targets[0];
      const cand = base ? `${base}/${spec}` : spec;
      const idx = resolveCandidateFileIdx(cand, fileIdxMap, noExtMap);
      if (idx >= 0) return idx;
      continue;
    }
    if (!rule.hasWildcard && spec === rule.prefix) {
      for (const t of rule.targets) {
        const idx = resolveCandidateFileIdx(t, fileIdxMap, noExtMap);
        if (idx >= 0) return idx;
      }
    } else if (rule.hasWildcard && spec.startsWith(rule.prefix)) {
      const rest = spec.slice(rule.prefix.length);
      for (const t of rule.targets) {
        const joined = t ? `${t.replace(/\/+$/, '')}/${rest}` : rest;
        const idx = resolveCandidateFileIdx(joined, fileIdxMap, noExtMap);
        if (idx >= 0) return idx;
      }
    }
  }
  return -1;
}

const LOCAL_DECL_IN_BARREL_RE = /(?:^|\n)\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+[A-Za-z_$]/;

/**
 * Extracts resolved cross-package / tsconfig-alias / 2-hop barrel-penetrated edges (`{ u, v, count }`)
 * for TS/JS/Svelte/Vue repositories where standard relative-path resolution misses monorepo hops.
 * Also attaches `edges.pureBarrelTargets` (`Map<barrelFile, string[]>`) for pass-through barrel demotion.
 */
export function buildTsMonorepoEdges(projectRoot, files, fileIdxMap) {
  if (!projectRoot || !existsSync(projectRoot) || !Array.isArray(files) || files.length === 0) return [];
  const tsJsIndices = [];
  for (let i = 0; i < files.length; i++) {
    if (/\.(?:[cm]?[jt]sx?|svelte|vue|astro)$/i.test(files[i])) tsJsIndices.push(i);
  }
  if (tsJsIndices.length === 0 || tsJsIndices.length > 8000) return [];

  const cacheKey = `${projectRoot}|${files.length}|${files[0]}|${files[files.length - 1]}`;
  const cached = MONO_CACHE.get(cacheKey);
  if (cached) return cached;

  const aliases = collectTsconfigAliases(projectRoot);
  const workspacePkgs = collectWorkspacePackages(projectRoot);
  const noExtMap = new Map();
  for (let i = 0; i < files.length; i++) {
    const stripped = files[i].replace(/\.[^/.]+$/, '');
    if (!noExtMap.has(stripped)) noExtMap.set(stripped, i);
  }
  const ctx = { fileIdxMap, noExtMap, workspacePkgs, aliases };

  // Pre-scan barrel index files (`index.ts` / `index.js`) for 1-hop and 2-hop `export ... from './Sub'` forwarding
  const directBarrelTargets = new Map();
  const pureBarrelSet = new Set();
  for (const idx of tsJsIndices) {
    const f = files[idx];
    if (!BARREL_BASENAME_RE.test(f)) continue;
    const raw = readUtf8Head(join(projectRoot, f), 12288);
    if (!raw) continue;
    const targets = [];
    for (const m of raw.matchAll(/\bexport\s+(?:\*|\{[^}]*\}|type\s+\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g)) {
      const targetIdx = resolveSpecToFileIdx(f, m[1], ctx);
      if (targetIdx >= 0 && targetIdx !== idx) targets.push(targetIdx);
    }
    if (targets.length > 0 && targets.length <= 24) {
      directBarrelTargets.set(idx, targets);
      if (!LOCAL_DECL_IN_BARREL_RE.test(raw)) {
        pureBarrelSet.add(idx);
      }
    }
  }

  // Expand 2-hop barrel chains (e.g. packages/pkg/index.ts -> packages/pkg/src/index.ts -> packages/pkg/src/Widget.tsx)
  const barrelTargets = new Map();
  const pureBarrelTargets = new Map();
  for (const [bIdx, hop1List] of directBarrelTargets.entries()) {
    const expanded = new Set();
    for (const h1 of hop1List) {
      const hop2List = directBarrelTargets.get(h1);
      if (hop2List) {
        for (const h2 of hop2List) {
          if (h2 !== bIdx) expanded.add(h2);
        }
      } else {
        expanded.add(h1);
      }
    }
    const finalList = [...expanded].slice(0, 24);
    if (finalList.length > 0) {
      barrelTargets.set(bIdx, finalList);
      if (pureBarrelSet.has(bIdx)) {
        pureBarrelTargets.set(files[bIdx], finalList.map((ti) => files[ti]));
      }
    }
  }

  if (aliases.length === 0 && workspacePkgs.size === 0 && barrelTargets.size === 0) {
    return [];
  }

  const pairCounts = new Map();
  const bump = (u, v) => {
    if (u === v || u < 0 || v < 0) return;
    const key = `${u}:${v}`;
    pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
  };

  for (const u of tsJsIndices) {
    const f = files[u];
    const raw = readUtf8Head(join(projectRoot, f));
    if (!raw) continue;
    for (const m of raw.matchAll(/(?:import|export)\s+(?:[^;\n]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1] || m[2];
      if (!spec) continue;
      const v = resolveSpecToFileIdx(f, spec, ctx);
      if (v < 0 || v === u) continue;
      if (!spec.startsWith('.')) bump(u, v);
      const forwarded = barrelTargets.get(v);
      if (forwarded) {
        for (const concreteIdx of forwarded) bump(u, concreteIdx);
      }
    }
  }

  // Also link pure barrel files directly to their concrete implementation targets so graph walks escape empty barrels
  for (const [bIdx, forwarded] of barrelTargets.entries()) {
    for (const concreteIdx of forwarded) bump(bIdx, concreteIdx);
  }

  const edges = [];
  for (const [key, count] of pairCounts.entries()) {
    const [uStr, vStr] = key.split(':');
    edges.push({ u: Number(uStr), v: Number(vStr), count });
  }
  edges.pureBarrelTargets = pureBarrelTargets;

  if (MONO_CACHE.size >= MONO_CACHE_MAX) {
    const oldest = MONO_CACHE.keys().next().value;
    if (oldest !== undefined) MONO_CACHE.delete(oldest);
  }
  MONO_CACHE.set(cacheKey, edges);
  return edges;
}
