// 跨进程单飞文件锁投影缓存与零子进程 Git 引用快速指纹器（O_CREAT|O_EXCL + kill(pid,0) ESRCH 自愈，<= 350 行）
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { sha256 } from '../shared/hash.mjs';
import { readJsonStrict } from '../shared/io.mjs';

export const CK_CACHE_SCHEMA = 'zc-idx-v1';
export const CK_SKIP_DIRS = [
  'node_modules', '.git', '.donegate', '.cockpit', '.dsh', '.deps', '.venv', 'venv',
  '__pycache__', '.pytest_cache', '.mypy_cache', 'target', 'build', 'dist', '_dist', '.next', 'vendor', 'coverage', 'reports'
];
const CK_SKIP_SET = new Set(CK_SKIP_DIRS);
const CK_ROOT_FILE_RE = /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|py|go|rs|java|kt|rb|php|c|cpp|h|cs|swift|toml|json|jsonl|cmd|sh|yml|yaml)$/i;
const CK_WAIT_SLICE = new Int32Array(new SharedArrayBuffer(4));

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
  let count = 0, maxMtime = 0, totalSize = 0;
  const bump = (abs) => {
    try {
      const st = statSync(abs);
      count++;
      totalSize += st.size;
      if (st.mtimeMs > maxMtime) maxMtime = Math.floor(st.mtimeMs);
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
  const nsTag = namespace ? `|ns:${namespace}` : '';
  return sha256(`${CK_CACHE_SCHEMA}${nsTag}|${root}|${headToken}|${count}|${maxMtime}|${totalSize}`).slice(0, 24);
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
