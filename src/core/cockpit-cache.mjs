// 跨进程单飞文件锁投影缓存、LRU 磁盘配额回收与零子进程 Git 引用快速指纹器（O_CREAT|O_EXCL + kill(pid,0) ESRCH 自愈）
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { sha256 } from '../shared/hash.mjs';
import { readJsonStrict } from '../shared/io.mjs';

export const CK_CACHE_SCHEMA = 'zc-idx-v2';
export const CK_SKIP_DIRS = [
  'node_modules', '.git', '.donegate', '.cockpit', '.dsh', '.deps', '.venv', 'venv',
  '__pycache__', '.pytest_cache', '.mypy_cache', 'target', 'build', 'dist', '_dist', '.next', 'vendor', 'coverage', 'reports'
];
const CK_SKIP_SET = new Set(CK_SKIP_DIRS);
const CK_ROOT_FILE_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|svelte|vue|astro|py|pyi|pyx|go|rs|java|kt|kts|scala|rb|php|c|cpp|cc|cxx|h|hpp|cs|swift|proto|graphql|gql|sql|cmake|toml|json|jsonl|cmd|sh|bash|yml|yaml)$/i;
const CK_WAIT_SLICE = new Int32Array(new SharedArrayBuffer(4));
const LRU_LAST_SWEEP_MS = new Map();

function computeEntryBytesRecursive(absPath) {
  try {
    const st = statSync(absPath);
    if (st.isFile()) return st.size;
    if (!st.isDirectory()) return 0;
    let sum = 0;
    for (const ent of readdirSync(absPath, { withFileTypes: true })) {
      sum += computeEntryBytesRecursive(join(absPath, ent.name));
    }
    return sum;
  } catch {
    return 0;
  }
}

/**
 * Unified LRU disk cache quota guard (prevents 380GB temp/cache explosion across hundreds of worktree checkouts).
 * Touches the active slot and evicts the least-recently-used unlocked slots when total bytes or slot count exceed limits.
 */
export function touchAndPruneCacheDir(cacheDir, {
  activeName = '',
  force = false,
  maxEntries = undefined,
  maxSlots: maxSlotsOpt = undefined,
  maxBytes: maxBytesOpt = undefined
} = {}) {
  const emptyStats = { removed: 0, remainingSlots: 0, totalBytes: 0 };
  if (!cacheDir || !existsSync(cacheDir)) return emptyStats;
  const now = Date.now();
  if (activeName) {
    const activeAbs = join(cacheDir, activeName);
    try {
      if (existsSync(activeAbs)) {
        const t = new Date(now);
        utimesSync(activeAbs, t, t);
      }
    } catch { /* ignore touch race */ }
  }
  const hasExplicitLimits = maxEntries !== undefined || maxSlotsOpt !== undefined || maxBytesOpt !== undefined;
  const lastSweep = LRU_LAST_SWEEP_MS.get(cacheDir) || 0;
  if (!force && !hasExplicitLimits && now - lastSweep < 20000) return emptyStats;
  LRU_LAST_SWEEP_MS.set(cacheDir, now);

  const explicitBytes = Number(maxBytesOpt);
  const maxMb = Number(process.env.COCKPIT_MAX_CACHE_MB || 8192);
  const maxBytes = Number.isFinite(explicitBytes) && explicitBytes > 0
    ? explicitBytes
    : (Number.isFinite(maxMb) && maxMb > 64 ? maxMb : 8192) * 1024 * 1024;

  const explicitSlots = Number(maxEntries ?? maxSlotsOpt);
  const maxSlotsRaw = Number(process.env.COCKPIT_MAX_CACHE_SLOTS || 32);
  const maxSlots = Number.isFinite(explicitSlots) && explicitSlots >= 1
    ? Math.floor(explicitSlots)
    : (Number.isFinite(maxSlotsRaw) && maxSlotsRaw >= 4 ? Math.floor(maxSlotsRaw) : 32);

  let dirEntries = [];
  try {
    dirEntries = readdirSync(cacheDir, { withFileTypes: true });
  } catch {
    return emptyStats;
  }

  const activeLocks = new Set(
    dirEntries
      .filter((e) => e.name.endsWith('.lock'))
      .map((e) => e.name.slice(0, -5))
  );

  const slots = [];
  let totalBytes = 0;
  for (const ent of dirEntries) {
    const name = ent.name;
    if (name.endsWith('.lock') || name.endsWith('.db-wal') || name.endsWith('.db-shm') || name.endsWith('.tmp')) continue;
    const abs = join(cacheDir, name);
    try {
      const st = statSync(abs);
      let bytes = ent.isDirectory() ? computeEntryBytesRecursive(abs) : st.size;
      if (ent.isFile() && name.endsWith('.db')) {
        for (const suf of ['-wal', '-shm']) {
          try { bytes += statSync(`${abs}${suf}`).size; } catch { /* ignore */ }
        }
      }
      totalBytes += bytes;
      slots.push({
        name,
        abs,
        isDir: ent.isDirectory(),
        isDb: ent.isFile() && name.endsWith('.db'),
        mtimeMs: st.mtimeMs,
        bytes,
        protected: name === activeName || activeLocks.has(name)
      });
    } catch { /* ignore vanished */ }
  }

  if (totalBytes <= maxBytes && slots.length <= maxSlots) {
    return { removed: 0, remainingSlots: slots.length, totalBytes };
  }
  slots.sort((a, b) => a.mtimeMs - b.mtimeMs);

  let removed = 0;
  let remainingSlots = slots.length;
  for (const slot of slots) {
    if (totalBytes <= maxBytes && remainingSlots <= maxSlots) break;
    if (slot.protected) continue;
    try {
      rmSync(slot.abs, { recursive: true, force: true });
      if (slot.isDb) {
        rmSync(`${slot.abs}-wal`, { force: true });
        rmSync(`${slot.abs}-shm`, { force: true });
      }
      totalBytes -= slot.bytes;
      remainingSlots--;
      removed++;
    } catch { /* ignore open handle on Windows */ }
  }
  return { removed, remainingSlots, totalBytes };
}

export function listRootRegularFiles(root) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (ent.isFile() && !ent.name.startsWith('.git') && CK_ROOT_FILE_RE.test(ent.name)) out.push(ent.name);
  }
  return out.sort();
}

export function discoverRepoScanDirs(root, skipSet = CK_SKIP_SET) {
  if (!existsSync(root)) return [];
  const dirs = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || skipSet.has(ent.name)) continue;
    dirs.push(ent.name);
  }
  return dirs.sort();
}

function resolveGitCommonAndGitDir(root) {
  const dotGit = join(root, '.git');
  if (!existsSync(dotGit)) return null;
  try {
    if (statSync(dotGit).isDirectory()) return { gitDir: dotGit, commonDir: dotGit };
    const ptr = readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/m);
    if (!ptr) return null;
    const gitDir = resolve(root, ptr[1].trim());
    const commFile = join(gitDir, 'commondir');
    const commonDir = existsSync(commFile) ? resolve(gitDir, readFileSync(commFile, 'utf8').trim()) : gitDir;
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

export function readGitHeadTokenFast(root, fallback = 'uncommitted') {
  const dirs = resolveGitCommonAndGitDir(root);
  if (!dirs) return fallback;
  try {
    const headRaw = readFileSync(join(dirs.gitDir, 'HEAD'), 'utf8').trim();
    if (!headRaw.startsWith('ref:')) return headRaw.slice(0, 40) || fallback;
    const refRel = headRaw.slice(4).trim();
    for (const base of [dirs.gitDir, dirs.commonDir]) {
      const loose = join(base, refRel);
      if (existsSync(loose)) return readFileSync(loose, 'utf8').trim().slice(0, 40);
    }
    const packed = join(dirs.commonDir, 'packed-refs');
    if (existsSync(packed)) {
      const hit = readFileSync(packed, 'utf8').split(/\r?\n/).find((l) => l.endsWith(' ' + refRel));
      if (hit) return hit.split(' ')[0].trim().slice(0, 40);
    }
    return refRel;
  } catch {
    return fallback;
  }
}

export function computeQuickRepoFingerprint(root, fallbackHead = '', namespace = '') {
  const headToken = readGitHeadTokenFast(root, fallbackHead || 'uncommitted');
  const entries = [];
  const bump = (abs) => {
    try {
      const st = statSync(abs);
      entries.push(JSON.stringify([relative(root, abs), st.size, st.mtimeMs, st.ctimeMs]));
    } catch { /* ignore */ }
  };
  for (const cfg of listRootRegularFiles(root)) {
    const p = join(root, cfg);
    if (existsSync(p)) bump(p);
  }
  const scanDirs = new Set([...discoverRepoScanDirs(root), 'tests']);
  for (const d of scanDirs) {
    const absD = join(root, d);
    if (!existsSync(absD)) continue;
    for (const f of walk(absD, { skipDirs: CK_SKIP_DIRS }).files) bump(f);
  }
  entries.sort();
  return sha256(JSON.stringify([CK_CACHE_SCHEMA, namespace, root, headToken, entries])).slice(0, 24);
}

function tryReadValidCache(cacheFile, root) {
  if (!existsSync(cacheFile)) return null;
  const cached = readJsonStrict(cacheFile);
  return (cached.ok && cached.value?.root === root) ? cached.value : null;
}

function isLockHolderDead(lockPath) {
  const info = readJsonStrict(lockPath);
  const pid = info.ok ? Number(info.value?.pid) : 0;
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e?.code === 'ESRCH';
  }
}

export function tryAcquireExclusiveLock(lockPath) {
  try {
    const fd = openSync(lockPath, 'wx');
    writeFileSync(fd, JSON.stringify({ pid: process.pid }), 'utf8');
    closeSync(fd);
    return 'ACQUIRED';
  } catch (e) {
    if (e?.code !== 'EEXIST') return 'UNAVAILABLE';
    if (isLockHolderDead(lockPath)) {
      try { unlinkSync(lockPath); } catch { /* ignore race */ }
    }
    return 'CONTENDED';
  }
}

function persistBuiltCache(cacheFile, computeFn) {
  const built = computeFn();
  try {
    const tmpWrite = `${cacheFile}.${process.pid}.tmp`;
    writeFileSync(tmpWrite, JSON.stringify(built), 'utf8');
    renameSync(tmpWrite, cacheFile);
  } catch { /* ignore write failure */ }
  return built;
}

export function runWithSingleflightCache(root, fallbackHead, computeFn, namespace = '') {
  const cacheDir = process.env.COCKPIT_CACHE_DIR || process.env.DONEGATE_COCKPIT_CACHE_DIR || tmpdir();
  const cacheFile = join(cacheDir, `zc-${CK_CACHE_SCHEMA}-${computeQuickRepoFingerprint(root, fallbackHead, namespace)}.json`);
  const lockPath = `${cacheFile}.lock`;
  for (;;) {
    const hit = tryReadValidCache(cacheFile, root);
    if (hit) return hit;
    const state = tryAcquireExclusiveLock(lockPath);
    if (state === 'UNAVAILABLE') return computeFn();
    if (state === 'ACQUIRED') {
      try {
        return tryReadValidCache(cacheFile, root) || persistBuiltCache(cacheFile, computeFn);
      } finally {
        try { unlinkSync(lockPath); } catch { /* ignore */ }
      }
    }
    Atomics.wait(CK_WAIT_SLICE, 0, 0, 25);
  }
}
