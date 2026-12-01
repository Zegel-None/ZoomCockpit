// 开源代码知识图谱单底座桥接器（对接 MIT 协议 codebase-memory-mcp 持久化 SQLite、FTS5 与调用枢纽，<= 350 行）
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { sha256 } from '../shared/hash.mjs';
import { readJsonStrict } from '../shared/io.mjs';
import { applyExportTruthToSymbols, isPhantomHubTarget, kneedleElbowCount, readExportTruth } from './cbm-export-truth.mjs';
import { buildCallEdgeTrustContext, classifyCallEdge, pickBestCallEdgeTrust } from './cbm-edge-trust.mjs';
import { CK_CACHE_SCHEMA, computeQuickRepoFingerprint, touchAndPruneCacheDir, tryAcquireExclusiveLock } from './cockpit-cache.mjs';
import { closeAllFtsHandles } from './sqlite-fts-engine.mjs';
import { closeAllVecHandles } from './local-models.mjs';

export { kneedleElbowCount } from './cbm-export-truth.mjs';

const CBM_WAIT_SLICE = new Int32Array(new SharedArrayBuffer(4));
const CBM_MEM_CACHE = new Map();
const CBM_BIN_LIVENESS_CACHE = new Map();
let cachedSqliteCtor = undefined;
let lastCbmDiagnostic = null;

export function getLastCbmDiagnostic() {
  return lastCbmDiagnostic ? { ...lastCbmDiagnostic } : null;
}

export function clearLastCbmDiagnostic() {
  lastCbmDiagnostic = null;
}

function recordCbmDiag(diag) {
  lastCbmDiagnostic = { ...diag, timestampMs: Date.now() };
  return null;
}

function loadDatabaseSyncCtor() {
  if (cachedSqliteCtor !== undefined) return cachedSqliteCtor;
  const origEmit = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    const msg = typeof warning === 'string' ? warning : warning?.message || '';
    if (!msg.includes('SQLite')) return origEmit.call(process, warning, ...rest);
  };
  try { cachedSqliteCtor = createRequire(import.meta.url)('node:sqlite')?.DatabaseSync || null; } catch { cachedSqliteCtor = null; }
  return cachedSqliteCtor;
}

export function isRunnableCbmBinary(binPath) {
  if (!binPath || !existsSync(binPath)) return false;
  let stamp = '';
  try {
    const st = statSync(binPath);
    if (!st.isFile() || st.size <= 0) return false;
    stamp = `${binPath}|${st.mtimeMs}|${st.size}`;
  } catch {
    return false;
  }
  const cached = CBM_BIN_LIVENESS_CACHE.get(stamp);
  if (cached !== undefined) return cached;
  // On Windows, a valid .exe file has no glibc dynamic linker mismatch; avoid false negatives on CLI flags or AV cold-start latency.
  if (process.platform === 'win32') {
    CBM_BIN_LIVENESS_CACHE.set(stamp, true);
    return true;
  }
  const probe = spawnSync(binPath, ['cli', '--help'], { input: '', encoding: 'utf8', timeout: 5000, windowsHide: true });
  const stderr = String(probe.stderr || '');
  const fatalLoader = Boolean(probe.error)
    || probe.status === 126
    || probe.status === 127
    || /GLIBC_|libc\.so|Exec format error|cannot execute binary file|not a dynamic executable/i.test(stderr);
  const ok = !fatalLoader;
  CBM_BIN_LIVENESS_CACHE.set(stamp, ok);
  return ok;
}

export function resolveCbmBinary(projectRoot) {
  const envBin = process.env.COCKPIT_CBM_BIN || process.env.DONEGATE_CBM_BIN;
  if (envBin === 'disabled') return null;
  if (envBin && isRunnableCbmBinary(envBin)) return envBin;
  const exe = process.platform === 'win32' ? 'codebase-memory-mcp.exe' : 'codebase-memory-mcp';
  const userHomes = [...new Set([homedir(), process.env.USERPROFILE, process.env.HOME].filter(Boolean))];
  const extraDirs = [
    ...(projectRoot ? [join(resolve(projectRoot), '.cockpit', 'bin'), join(resolve(projectRoot), 'workflows', '.deps', '_shared', '.bin')] : []),
    ...userHomes.flatMap((h) => [join(h, '.cache', 'zoom-cockpit', 'bin'), join(h, '.dsh', 'tools', 'zoom-cockpit', 'bin')]),
    ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'zoom-cockpit', 'bin')] : []),
    ...(process.env.PATH || '').split(delimiter).filter(Boolean)
  ];
  for (const dir of extraDirs) {
    const cand = join(dir, exe);
    if (isRunnableCbmBinary(cand)) return cand;
  }
  return null;
}

export function closeAllCbmHandles() {
  for (const [, h] of CBM_MEM_CACHE.entries()) {
    try { h?.db?.close(); } catch { /* ignore */ }
  }
  CBM_MEM_CACHE.clear();
  closeAllFtsHandles();
  closeAllVecHandles();
}

function readValidSlotReady(readyFile, fp) {
  if (!existsSync(readyFile)) return null;
  const doc = readJsonStrict(readyFile);
  return (doc.ok && doc.value?.fp === fp && doc.value?.dbPath && existsSync(doc.value.dbPath)) ? doc.value : null;
}

function locateProjectSqliteFile(slotDir, stdoutText) {
  const firstBrace = stdoutText.indexOf('{');
  if (firstBrace >= 0) {
    try {
      const parsed = JSON.parse(stdoutText.slice(firstBrace).split(/\r?\n/)[0]);
      const explicitDb = parsed?.db_path || parsed?.database_path;
      if (explicitDb && existsSync(explicitDb)) {
        return { project: parsed.project || explicitDb.split(/[\\/]/).pop().replace(/\.db$/i, ''), dbPath: resolve(explicitDb) };
      }
      const byName = parsed?.project ? join(slotDir, `${parsed.project}.db`) : '';
      if (byName && existsSync(byName)) return { project: parsed.project, dbPath: byName };
    } catch { /* fall through */ }
  }
  if (!existsSync(slotDir)) return null;
  const dbName = readdirSync(slotDir).find((f) => f.endsWith('.db') && f !== '_config.db' && f !== 'activity.db');
  return dbName ? { project: dbName.slice(0, -3), dbPath: join(slotDir, dbName) } : null;
}

function cbmCloseStaleHandlesForRoot(root) {
  for (const [key, h] of CBM_MEM_CACHE.entries()) {
    if (h?.root !== root) continue;
    try { h.db?.close(); } catch { /* ignore */ }
    CBM_MEM_CACHE.delete(key);
  }
}

export function resolveLocateCbmTimeoutMs() {
  const raw = process.env.COCKPIT_CBM_TIMEOUT_MS;
  if (raw === undefined || raw === '') return 20000;
  const low = String(raw).trim().toLowerCase();
  if (low === 'infinity' || low === 'none' || low === 'off') return Infinity;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 20000;
}

export function resolveCbmIndexTimeoutMs() {
  const raw = process.env.COCKPIT_CBM_INDEX_TIMEOUT_MS ?? process.env.COCKPIT_CBM_TIMEOUT_MS;
  if (raw === undefined || raw === '') return 180000;
  const low = String(raw).trim().toLowerCase();
  if (low === 'infinity' || low === 'none' || low === 'off') return Infinity;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 180000;
}

function runCbmIndexSync(bin, root, slotDir, readyFile, fp, deadline) {
  cbmCloseStaleHandlesForRoot(root);
  const absSlotDir = resolve(slotDir);
  mkdirSync(absSlotDir, { recursive: true });
  const cliArgs = ['cli', '--quiet', 'index_repository', JSON.stringify({ repo_path: root })];
  const opts = { cwd: absSlotDir, env: { ...process.env, CBM_CACHE_DIR: absSlotDir }, encoding: 'utf8', windowsHide: true };
  const maxIndexMs = resolveCbmIndexTimeoutMs();
  const index = () => {
    const remaining = deadline - performance.now();
    if (!(remaining > 0)) return null;
    const perAttemptMs = Math.min(maxIndexMs, remaining);
    return spawnSync(bin, cliArgs, {
      ...opts,
      ...(Number.isFinite(perAttemptMs) ? { timeout: Math.max(1, Math.floor(perAttemptMs)) } : {})
    });
  };
  let r = index();
  if (r && (r.error || r.status !== 0) && deadline - performance.now() > 2000) {
    Atomics.wait(CBM_WAIT_SLICE, 0, 0, 200);
    r = index();
  }
  if (!r || r.error || r.status !== 0) {
    const isTimeout = r?.error?.code === 'ETIMEDOUT';
    const errDetail = String(r?.error?.message || r?.stderr || r?.stdout || '').trim().slice(0, 240);
    recordCbmDiag({
      ok: false,
      reason: isTimeout ? 'cbm_timeout' : `cbm_index_failed:${r?.status ?? r?.error?.code ?? 'unknown'}`,
      cacheDir: absSlotDir,
      stderr: errDetail,
      status: r?.status ?? null
    });
    if (isTimeout && process.env.COCKPIT_SILENT_CBM_WARN !== '1') {
      process.stderr.write(`[zoom-cockpit] warn: CBM indexing timed out for ${root}; set COCKPIT_CBM_TIMEOUT_MS to increase.\n`);
    }
    return null;
  }
  const found = locateProjectSqliteFile(absSlotDir, r.stdout || '');
  if (!found) {
    recordCbmDiag({
      ok: false,
      reason: 'cbm_sqlite_not_found',
      cacheDir: absSlotDir,
      stderr: String(r.stdout || r.stderr || '').trim().slice(0, 240),
      status: r.status
    });
    return null;
  }
  const payload = { fp, project: found.project, dbPath: found.dbPath };
  const tmpFile = `${readyFile}.${process.pid}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
  renameSync(tmpFile, readyFile);
  return payload;
}

export function resolveCbmCacheBaseDirs() {
  const rawEnv = String(process.env.COCKPIT_CBM_CACHE_DIR || process.env.DONEGATE_CBM_CACHE_DIR || '').trim();
  const defaultDir = resolve(join(tmpdir(), `zoom-cockpit-cbm-${CK_CACHE_SCHEMA}`));
  if (!rawEnv) return [{ dir: defaultDir, isExplicit: false }];
  const explicitDir = resolve(rawEnv);
  if (explicitDir === defaultDir) return [{ dir: explicitDir, isExplicit: true }];
  return [{ dir: explicitDir, isExplicit: true }, { dir: defaultDir, isExplicit: false }];
}

function tryOpenCbmInBaseDir(bin, root, fp, baseDir, deadline, DatabaseSync) {
  try {
    mkdirSync(baseDir, { recursive: true });
  } catch (err) {
    recordCbmDiag({ ok: false, reason: 'cbm_cache_dir_unwritable', cacheDir: baseDir, stderr: err?.message || String(err) });
    return { status: 'cache_error' };
  }
  const slotKey = sha256(root).slice(0, 16);
  const slotName = `repo-${slotKey}`;
  touchAndPruneCacheDir(baseDir, { activeName: slotName });
  const slotDir = join(baseDir, slotName);
  const readyFile = join(slotDir, 'zc-ready.json');
  const lockPath = join(baseDir, `${slotName}.lock`);

  let ready = readValidSlotReady(readyFile, fp);
  while (!ready) {
    if (performance.now() >= deadline) {
      recordCbmDiag({ ok: false, reason: 'cbm_lock_timeout', cacheDir: baseDir });
      return { status: 'timeout' };
    }
    const st = tryAcquireExclusiveLock(lockPath);
    if (st === 'UNAVAILABLE') {
      recordCbmDiag({ ok: false, reason: 'cbm_lock_unavailable', cacheDir: baseDir });
      return { status: 'cache_error' };
    }
    if (st === 'ACQUIRED') {
      try {
        ready = readValidSlotReady(readyFile, fp) || runCbmIndexSync(bin, root, slotDir, readyFile, fp, deadline);
      } finally {
        try { unlinkSync(lockPath); } catch { /* ignore */ }
      }
      break;
    }
    Atomics.wait(CBM_WAIT_SLICE, 0, 0, Math.max(0, Math.min(25, deadline - performance.now())));
    ready = readValidSlotReady(readyFile, fp);
  }
  if (!ready) return { status: 'index_failed' };
  try {
    const db = new DatabaseSync(ready.dbPath, { open: true, readOnly: true });
    return { status: 'ok', handle: { db, project: ready.project, dbPath: ready.dbPath, root, fp, cacheDir: baseDir } };
  } catch (err) {
    recordCbmDiag({ ok: false, reason: 'cbm_db_open_failed', cacheDir: baseDir, stderr: err?.message || String(err) });
    return { status: 'db_error' };
  }
}

export function openCbmGraphHandle(projectRoot, { timeoutMs = Infinity } = {}) {
  const deadline = performance.now() + timeoutMs;
  const DatabaseSync = loadDatabaseSyncCtor();
  if (!DatabaseSync) return recordCbmDiag({ ok: false, reason: 'sqlite_unavailable' });
  const envBin = process.env.COCKPIT_CBM_BIN || process.env.DONEGATE_CBM_BIN;
  if (envBin === 'disabled') return recordCbmDiag({ ok: false, reason: 'cbm_disabled' });
  const bin = resolveCbmBinary(projectRoot);
  if (!bin) return recordCbmDiag({ ok: false, reason: 'cbm_binary_missing' });
  if (!existsSync(projectRoot)) return recordCbmDiag({ ok: false, reason: 'project_root_missing' });
  const root = realpathSync(resolve(projectRoot));
  const fp = computeQuickRepoFingerprint(root);
  const memKey = `${root}|${fp}`;
  if (CBM_MEM_CACHE.has(memKey)) {
    const cached = CBM_MEM_CACHE.get(memKey);
    lastCbmDiagnostic = { ok: true, reason: 'ok', cacheDir: cached.cacheDir || null, fallbackUsed: Boolean(cached.fallbackUsed) };
    return cached;
  }

  const candidates = resolveCbmCacheBaseDirs();
  for (let i = 0; i < candidates.length; i++) {
    const { dir, isExplicit } = candidates[i];
    const attempt = tryOpenCbmInBaseDir(bin, root, fp, dir, deadline, DatabaseSync);
    if (attempt.status === 'ok') {
      const handle = { ...attempt.handle, fallbackUsed: i > 0 };
      CBM_MEM_CACHE.set(memKey, handle);
      lastCbmDiagnostic = { ok: true, reason: 'ok', cacheDir: dir, fallbackUsed: i > 0 };
      return handle;
    }
    if (attempt.status === 'timeout') return null;
    if (isExplicit && i + 1 < candidates.length && process.env.COCKPIT_SILENT_CBM_WARN !== '1') {
      process.stderr.write(
        `[zoom-cockpit] warn: COCKPIT_CBM_CACHE_DIR (${dir}) failed (${lastCbmDiagnostic?.reason || attempt.status}); falling back to ${candidates[i + 1].dir}.\n`
      );
    }
  }
  return null;
}

function parseJsonProps(raw) {
  if (!raw || raw === '{}') return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

export function getCbmGraphSummary(projectRoot) {
  const h = openCbmGraphHandle(projectRoot);
  if (!h) return { available: false, engine: 'codebase-memory-mcp', totalNodes: 0, totalEdges: 0, byLabel: {} };
  const labelRows = h.db.prepare('SELECT label, COUNT(*) AS cnt FROM nodes GROUP BY label').all();
  const edgeRow = h.db.prepare('SELECT COUNT(*) AS cnt FROM edges').get();
  const byLabel = {};
  let totalNodes = 0;
  for (const r of labelRows) {
    byLabel[r.label] = Number(r.cnt);
    totalNodes += Number(r.cnt);
  }
  return { available: true, engine: 'codebase-memory-mcp (MIT)', totalNodes, totalEdges: Number(edgeRow?.cnt || 0), byLabel };
}

export function queryCbmFileGraph(projectRoot, relFile) {
  const h = openCbmGraphHandle(projectRoot);
  const norm = String(relFile || '').replace(/\\/g, '/');
  if (!h || !norm) return null;
  const trustCtx = buildCallEdgeTrustContext(h.root, { handle: h });
  const symRows = h.db.prepare(
    "SELECT name, label, start_line, end_line, properties FROM nodes WHERE file_path = ? AND label IN ('Function', 'Method', 'Class', 'Variable') ORDER BY start_line ASC, id ASC"
  ).all(norm);
  const symbols = applyExportTruthToSymbols(symRows.map((r) => {
    const p = parseJsonProps(r.properties);
    return {
      name: r.name, label: r.label, startLine: Number(r.start_line || 0), endLine: Number(r.end_line || 0),
      isExported: Boolean(p.is_exported), signature: p.signature || '', cognitive: Number(p.cognitive || 0)
    };
  }), readExportTruth(h.root, norm));
  const impRows = h.db.prepare(
    "SELECT DISTINCT t.file_path AS file, t.name AS name FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'IMPORTS' AND s.file_path = ? AND t.file_path != '' ORDER BY t.file_path"
  ).all(norm);
  const inRows = h.db.prepare(
    "SELECT s.file_path AS file, s.name AS symbol, GROUP_CONCAT(DISTINCT t.name) AS targetSyms, MIN(CAST(coalesce(json_extract(e.properties,'$.line'), 0) AS INTEGER)) AS line FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'CALLS' AND t.file_path = ? AND s.file_path != '' AND s.file_path != ? GROUP BY s.file_path, s.name ORDER BY s.file_path, s.name"
  ).all(norm, norm);
  const outRows = h.db.prepare(
    "SELECT DISTINCT t.file_path AS file, t.name AS symbol, t.start_line AS targetLine FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'CALLS' AND s.file_path = ? AND t.file_path != '' AND t.file_path != ? ORDER BY t.file_path, t.name"
  ).all(norm, norm);
  const spawnRows = h.db.prepare(
    "SELECT t.name AS program, MIN(CAST(coalesce(json_extract(e.properties,'$.line'), 0) AS INTEGER)) AS line FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'SPAWNS' AND s.file_path = ? AND t.name != '<dynamic>' GROUP BY t.name ORDER BY t.name"
  ).all(norm);
  const httpRows = h.db.prepare(
    "SELECT DISTINCT t.name AS route FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'HTTP_CALLS' AND s.file_path = ? ORDER BY t.name"
  ).all(norm);
  const docRows = h.db.prepare(
    "SELECT DISTINCT s.file_path AS docFile, s.label AS docLabel, s.name AS title FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type IN ('REFERENCES_FILE', 'MENTIONS') AND t.file_path = ? AND s.file_path LIKE '%.md' ORDER BY s.file_path"
  ).all(norm);
  return {
    symbols,
    imports: impRows.map((r) => r.file || r.name).filter(Boolean),
    inboundCallers: inRows.map((r) => ({ file: r.file, symbol: r.symbol, line: Number(r.line || 0), trust: pickBestCallEdgeTrust(r.file, norm, String(r.targetSyms || '').split(',').filter(Boolean), trustCtx) })),
    outboundCallees: outRows.map((r) => ({ file: r.file, symbol: r.symbol, targetLine: Number(r.targetLine || 0), trust: classifyCallEdge(norm, r.file, r.symbol, trustCtx) })),
    spawns: spawnRows.map((r) => ({ program: r.program, line: Number(r.line || 0) })),
    httpRoutes: httpRows.map((r) => r.route).filter(Boolean),
    docMentions: docRows.map((r) => ({ docFile: r.docFile, docLabel: r.docLabel, title: r.title }))
  };
}

function collectTwoHopCalls(db, seedNodes, direction, trustCtx) {
  if (seedNodes.length === 0) return [];
  const sql = direction === 'in'
    ? "SELECT s.id, s.name, s.file_path, s.start_line, s.end_line FROM edges e JOIN nodes s ON e.source_id = s.id WHERE e.type = 'CALLS' AND e.target_id = ? AND s.file_path != ''"
    : "SELECT t.id, t.name, t.file_path, t.start_line, t.end_line FROM edges e JOIN nodes t ON e.target_id = t.id WHERE e.type = 'CALLS' AND e.source_id = ? AND t.file_path != ''";
  const stmt = db.prepare(sql);
  const visited = new Set(seedNodes.map((d) => d.id)), out = [];
  let frontier = seedNodes.map((d) => ({ id: d.id, file: d.file_path, name: d.name }));
  for (let hop = 1; hop <= 2; hop++) {
    const next = [];
    for (const cur of frontier) {
      for (const r of stmt.all(cur.id)) {
        if (visited.has(r.id)) continue;
        visited.add(r.id);
        next.push({ id: r.id, file: r.file_path, name: r.name });
        const trust = direction === 'in'
          ? classifyCallEdge(r.file_path, cur.file, cur.name, trustCtx)
          : classifyCallEdge(cur.file, r.file_path, r.name, trustCtx);
        out.push({ hop, name: r.name, file: r.file_path, startLine: Number(r.start_line || 0), endLine: Number(r.end_line || 0), trust });
      }
    }
    frontier = next;
  }
  return out;
}

function queryCbmFtsFallback(db, term) {
  const words = term
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9\u4e00-\u9fff]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
  if (words.length === 0) return [];
  const ftsQuery = words.map((w) => `"${w.replace(/"/g, '')}"`).join(' AND ');
  try {
    return db.prepare(
      "SELECT n.id, n.name, n.label, n.file_path, n.start_line, n.end_line, n.properties FROM nodes_fts f JOIN nodes n ON n.id = f.rowid WHERE nodes_fts MATCH ? AND n.label IN ('Function', 'Method', 'Class', 'Variable', 'Route', 'File') AND (n.file_path != '' OR n.label = 'Route') ORDER BY bm25(nodes_fts) ASC LIMIT 12"
    ).all(ftsQuery);
  } catch {
    return [];
  }
}

export function queryCbmSymbolTrace(projectRoot, queryTerm) {
  const h = openCbmGraphHandle(projectRoot);
  const term = String(queryTerm || '').trim();
  if (!h || !term) return null;
  let matchTier = 'exact';
  let defs = h.db.prepare(
    "SELECT id, name, label, file_path, start_line, end_line, properties FROM nodes WHERE name = ? AND label IN ('Function', 'Method', 'Class', 'Variable', 'Route') AND (file_path != '' OR label = 'Route') ORDER BY start_line ASC"
  ).all(term);
  if (defs.length === 0) {
    matchTier = 'like';
    defs = h.db.prepare(
      "SELECT id, name, label, file_path, start_line, end_line, properties FROM nodes WHERE name LIKE ? ESCAPE '\\' AND label IN ('Function', 'Method', 'Class', 'Variable', 'Route') AND (file_path != '' OR label = 'Route') ORDER BY length(name) ASC, start_line ASC LIMIT 20"
    ).all(`%${term.replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (defs.length === 0) {
    matchTier = 'fts';
    defs = queryCbmFtsFallback(h.db, term);
  }
  if (defs.length === 0) return null;
  const fnDefs = defs.filter((d) => d.label === 'Function' || d.label === 'Method');
  const trustCtx = buildCallEdgeTrustContext(h.root, { handle: h });
  return {
    matchTier,
    definitions: defs.map((d) => ({
      name: d.name, label: d.label, file: d.file_path,
      startLine: Number(d.start_line || 0), endLine: Number(d.end_line || 0),
      signature: parseJsonProps(d.properties).signature || ''
    })),
    callers: collectTwoHopCalls(h.db, fnDefs, 'in', trustCtx),
    callees: collectTwoHopCalls(h.db, fnDefs, 'out', trustCtx)
  };
}

function cbmSelectGroupHubs(byFn, gid) {
  const mine = [...byFn.values()].filter((x) => x.owners.includes(gid)).map((x) => ({
    signature: x.signature, extFiles: x.callerFiles.size, crossContracts: [...x.crossGroups]
  }));
  const crossList = mine.filter((s) => s.crossContracts.length > 0).sort((a, b) => (b.crossContracts.length * b.extFiles) - (a.crossContracts.length * a.extFiles) || b.extFiles - a.extFiles);
  const crossKnee = kneedleElbowCount(crossList.map((s) => s.crossContracts.length * s.extFiles));
  const selectedCross = crossList.slice(0, crossKnee);
  const intraList = mine.filter((s) => s.crossContracts.length === 0 && s.extFiles > 0).sort((a, b) => b.extFiles - a.extFiles);
  const intraKnee = selectedCross.length <= 1 ? kneedleElbowCount(intraList.map((s) => s.extFiles)) : 0;
  return {
    totalExported: mine.length, crossTotal: crossList.length,
    uniformCross: crossList.length > 1 && crossKnee === 0,
    selectedCross, selectedIntra: intraList.slice(0, intraKnee)
  };
}

export function queryCbmContractHubs(projectRoot, ownerMap, groupIds, isZeroContract) {
  const h = openCbmGraphHandle(projectRoot);
  if (!h) return { uniqueSymbolCount: 0, hubsByContract: {}, hubsByDomain: {} };
  const trustCtx = buildCallEdgeTrustContext(h.root, { handle: h, ownerMap });
  const rows = h.db.prepare(
    "SELECT t.id, t.label AS label, t.file_path AS file, t.name AS symbol, t.properties AS props, s.file_path AS callerFile FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type = 'CALLS' AND t.label IN ('Function', 'Method', 'Class') AND t.file_path != '' AND s.file_path != '' AND s.file_path != t.file_path"
  ).all();
  const byFn = new Map();
  for (const r of rows) {
    const owners = ownerMap.get(r.file) || [];
    if (owners.length === 0 || isPhantomHubTarget(projectRoot, r)) continue;
    if (classifyCallEdge(r.callerFile, r.file, r.symbol, trustCtx) === 'inferred') continue;
    let rec = byFn.get(r.id);
    if (!rec) {
      const sig = parseJsonProps(r.props).signature || '()';
      rec = { file: r.file, symbol: r.symbol, signature: `${r.symbol}${sig}`, owners, callerFiles: new Set(), crossGroups: new Set() };
      byFn.set(r.id, rec);
    }
    rec.callerFiles.add(r.callerFile);
    for (const so of ownerMap.get(r.callerFile) || []) {
      if (so && !owners.includes(so)) rec.crossGroups.add(so);
    }
  }
  const hubsMap = {};
  for (const gid of groupIds) hubsMap[gid] = cbmSelectGroupHubs(byFn, gid);
  const fnCountRow = h.db.prepare("SELECT COUNT(DISTINCT name) AS cnt FROM nodes WHERE label IN ('Function', 'Method') AND file_path != ''").get();
  return {
    uniqueSymbolCount: Number(fnCountRow?.cnt || 0),
    hubsByContract: isZeroContract ? {} : hubsMap,
    hubsByDomain: isZeroContract ? hubsMap : {}
  };
}

export function queryCbmImpactGraph(projectRoot, selfFilesSet, rawTargets = [], { handle } = {}) {
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;
  if (!h) return [];
  const hits = [];
  const fileEdgeStmt = h.db.prepare(
    "SELECT DISTINCT s.file_path AS file, e.type AS edgeType, t.name AS sym, e.properties AS props FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE t.file_path = ? AND e.type IN ('CALLS', 'IMPORTS', 'USAGE', 'WRITES', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'OVERRIDE', 'DECORATES', 'TESTS', 'TESTS_FILE', 'FILE_CHANGES_WITH', 'HTTP_CALLS', 'CONFIGURES', 'DEPENDS_ON', 'REFERENCES_FILE') AND s.file_path != '' AND s.file_path NOT LIKE '%.md'"
  );
  const reverseCochangeStmt = h.db.prepare(
    "SELECT DISTINCT t.file_path AS file, e.type AS edgeType, s.name AS sym, e.properties AS props FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE s.file_path = ? AND e.type = 'FILE_CHANGES_WITH' AND t.file_path != '' AND t.file_path NOT LIKE '%.md'"
  );
  for (const sf of selfFilesSet) {
    for (const r of fileEdgeStmt.all(sf)) {
      if (!selfFilesSet.has(r.file)) {
        hits.push({ file: r.file, token: r.sym || sf, kind: `cbm-${r.edgeType.toLowerCase()}`, line: Number(parseJsonProps(r.props).line || 1) });
      }
    }
    try {
      for (const r of reverseCochangeStmt.all(sf)) {
        if (!selfFilesSet.has(r.file)) {
          hits.push({ file: r.file, token: r.sym || sf, kind: 'cbm-file_changes_with', line: 1 });
        }
      }
    } catch { /* ignore if minimal synthetic db */ }
  }
  const symStmt = h.db.prepare(
    "SELECT DISTINCT s.file_path AS file, e.type AS edgeType, t.name AS sym, e.properties AS props FROM edges e JOIN nodes s ON e.source_id = s.id JOIN nodes t ON e.target_id = t.id WHERE e.type IN ('CALLS', 'USAGE', 'WRITES', 'INHERITS', 'IMPLEMENTS', 'OVERRIDES', 'OVERRIDE', 'DECORATES', 'TESTS') AND t.name = ? AND s.file_path != ''"
  );
  for (const rt of rawTargets) {
    if (rt.includes('/') || rt.startsWith('#')) continue;
    for (const r of symStmt.all(rt)) {
      if (!selfFilesSet.has(r.file)) {
        hits.push({ file: r.file, token: r.sym, kind: `cbm-${String(r.edgeType || 'calls').toLowerCase()}`, line: Number(parseJsonProps(r.props).line || 1) });
      }
    }
  }
  return hits;
}
