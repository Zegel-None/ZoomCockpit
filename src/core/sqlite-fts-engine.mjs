// Native C-level SQLite FTS5 homogeneous file & AST-symbol BM25 engine (built-in node:sqlite, zero external deps)
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sha256 } from '../shared/hash.mjs';
import { CK_CACHE_SCHEMA } from './cockpit-cache.mjs';

const FTS_ENGINE_VERSION = 'zc-fts5-v4';
const FTS_MEM_HANDLES = new Map();
const FTS_MEM_MAX = 8;
const MAX_INDEX_FILE_BYTES = 524288; // 512 KB covers large modules like Django query.py without OOM on minified bundles
const LITE_DEF_RE = /^(\s*)(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:async\s+)?(?:def|class|function|func|fn|struct|interface|type|enum|trait|impl)\s+([A-Za-z_][A-Za-z0-9_]*)/;

let sqliteCtor = undefined;

function getDatabaseSyncCtor() {
  if (sqliteCtor !== undefined) return sqliteCtor;
  const origEmit = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    const msg = typeof warning === 'string' ? warning : warning?.message || '';
    if (!msg.includes('SQLite')) return origEmit.call(process, warning, ...rest);
  };
  try {
    sqliteCtor = createRequire(import.meta.url)('node:sqlite')?.DatabaseSync || null;
  } catch {
    sqliteCtor = null;
  }
  return sqliteCtor;
}

function readUtf8Bounded(absPath, size) {
  if (size <= MAX_INDEX_FILE_BYTES) return readFileSync(absPath, 'utf8');
  const fd = openSync(absPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(MAX_INDEX_FILE_BYTES);
    const n = readSync(fd, buf, 0, MAX_INDEX_FILE_BYTES, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function extractLightweightSymbolSpans(lines) {
  const defs = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LITE_DEF_RE);
    if (!m) continue;
    defs.push({
      name: m[2],
      label: /\bclass\b|\bstruct\b|\binterface\b|\btrait\b/.test(lines[i]) ? 'Class' : 'Function',
      qn: m[2],
      startLine: i + 1
    });
  }
  if (defs.length === 0) return [];
  const spans = [];
  for (let i = 0; i < defs.length; i++) {
    const cur = defs[i];
    const nextStart = i + 1 < defs.length ? defs[i + 1].startLine - 1 : lines.length;
    const endLine = Math.max(cur.startLine, Math.min(lines.length, nextStart, cur.startLine + 160));
    spans.push({
      name: cur.name,
      label: cur.label,
      qn: cur.qn,
      startLine: cur.startLine,
      endLine
    });
  }
  return spans.slice(0, 140);
}

function loadCbmSymbolsByFile(handle, files) {
  const byFile = new Map();
  if (!handle?.db || !handle?.project || files.length === 0) return byFile;
  try {
    const rows = handle.db.prepare(
      "SELECT file_path, name, label, qualified_name, start_line, end_line FROM nodes WHERE project = ? AND label IN ('Function', 'Method', 'Class', 'Struct', 'Interface') AND file_path != '' ORDER BY file_path ASC, start_line ASC"
    ).all(handle.project);
    for (const r of rows) {
      const f = String(r.file_path || '').replace(/\\/g, '/').replace(/^\.\//, '');
      if (!f) continue;
      let list = byFile.get(f);
      if (!list) {
        list = [];
        byFile.set(f, list);
      }
      if (list.length < 160) {
        list.push({
          name: String(r.name || ''),
          label: String(r.label || 'Function'),
          qn: String(r.qualified_name || r.name || ''),
          startLine: Math.max(1, Number(r.start_line || 1)),
          endLine: Math.max(1, Number(r.end_line || r.start_line || 1))
        });
      }
    }
  } catch {
    // Minimal synthetic test DBs may omit start_line / end_line
  }
  return byFile;
}

function initFtsSchema(db) {
  // Separate homogeneous FTS5 tables prevent tiny 2-line functions from distorting file-level avgdl in bm25()
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_meta (
      id INTEGER PRIMARY KEY,
      file TEXT UNIQUE NOT NULL,
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      sym_count INTEGER NOT NULL DEFAULT 0,
      is_sentinel INTEGER NOT NULL DEFAULT 0
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS files_fts USING fts5(
      tokens,
      tokenize = 'unicode61 tokenchars ''_'''
    );
    CREATE TABLE IF NOT EXISTS sym_chunks (
      id INTEGER PRIMARY KEY,
      file TEXT NOT NULL,
      symbol_name TEXT NOT NULL,
      symbol_label TEXT NOT NULL,
      qualified_name TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      is_sentinel INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sym_chunks_file ON sym_chunks(file);
    CREATE VIRTUAL TABLE IF NOT EXISTS symbols_fts USING fts5(
      tokens,
      tokenize = 'unicode61 tokenchars ''_'''
    );
  `);
}

function ensurePaddingSentinels(db) {
  const fRow = db.prepare('SELECT COUNT(*) AS cnt FROM file_meta WHERE is_sentinel = 1').get();
  if (Number(fRow?.cnt || 0) < 4) {
    const insFile = db.prepare('INSERT OR IGNORE INTO file_meta (file, mtime_ms, size, sym_count, is_sentinel) VALUES (?, 0, 0, 0, 1)');
    const insFileFts = db.prepare('INSERT INTO files_fts (rowid, tokens) VALUES (?, ?)');
    for (let i = 0; i < 4; i++) {
      const r = insFile.run(`__sentinel_file_${i}__`);
      if (r.changes > 0) insFileFts.run(r.lastInsertRowid, '__zc_inert_sentinel__');
    }
  }
  const sRow = db.prepare('SELECT COUNT(*) AS cnt FROM sym_chunks WHERE is_sentinel = 1').get();
  if (Number(sRow?.cnt || 0) < 4) {
    const insSym = db.prepare('INSERT INTO sym_chunks (file, symbol_name, symbol_label, qualified_name, start_line, end_line, is_sentinel) VALUES (?, ?, ?, ?, 0, 0, 1)');
    const insSymFts = db.prepare('INSERT INTO symbols_fts (rowid, tokens) VALUES (?, ?)');
    for (let i = 0; i < 4; i++) {
      const r = insSym.run(`__sentinel_sym_${i}__`, '', '', '');
      insSymFts.run(r.lastInsertRowid, '__zc_inert_sentinel__');
    }
  }
}

function openRepoFtsDb(projectRoot) {
  const DatabaseSync = getDatabaseSyncCtor();
  if (!DatabaseSync || !projectRoot || !existsSync(projectRoot)) return null;
  let root;
  try {
    root = realpathSync(resolve(projectRoot));
  } catch {
    return null;
  }
  const cached = FTS_MEM_HANDLES.get(root);
  if (cached) return cached;

  const baseDir = process.env.COCKPIT_FTS_CACHE_DIR
    || join(tmpdir(), `zoom-cockpit-fts-${CK_CACHE_SCHEMA}-${FTS_ENGINE_VERSION}`);
  let db = null;
  try {
    mkdirSync(baseDir, { recursive: true });
    const dbPath = join(baseDir, `fts-${sha256(root).slice(0, 16)}.db`);
    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    initFtsSchema(db);
    ensurePaddingSentinels(db);
  } catch {
    try { db?.close(); } catch { /* ignore */ }
    try {
      db = new DatabaseSync(':memory:');
      initFtsSchema(db);
      ensurePaddingSentinels(db);
    } catch {
      return null;
    }
  }

  if (FTS_MEM_HANDLES.size >= FTS_MEM_MAX) {
    const oldestKey = FTS_MEM_HANDLES.keys().next().value;
    if (oldestKey !== undefined) {
      try { FTS_MEM_HANDLES.get(oldestKey)?.db?.close(); } catch { /* ignore */ }
      FTS_MEM_HANDLES.delete(oldestKey);
    }
  }
  const entry = { db, root };
  FTS_MEM_HANDLES.set(root, entry);
  return entry;
}

export function closeAllFtsHandles() {
  for (const [, h] of FTS_MEM_HANDLES.entries()) {
    try { h?.db?.close(); } catch { /* ignore */ }
  }
  FTS_MEM_HANDLES.clear();
}

function buildTokenStream(tokenizeFn, text) {
  return tokenizeFn(text, { includeCjkGrams: true }).join(' ');
}

function syncRepoFtsChunks(db, projectRoot, files, tokenizeFn, handle = null) {
  const metaRows = db.prepare('SELECT id, file, mtime_ms, size, sym_count FROM file_meta WHERE is_sentinel = 0').all();
  const metaMap = new Map(metaRows.map((r) => [r.file, r]));
  const staleFiles = [];

  for (const file of files) {
    const absPath = join(projectRoot, file);
    let st;
    try {
      st = statSync(absPath);
    } catch {
      continue;
    }
    const prev = metaMap.get(file);
    if (!prev || prev.mtime_ms !== st.mtimeMs || prev.size !== st.size || (handle && prev.sym_count === 0)) {
      staleFiles.push({ prevId: prev?.id ?? null, file, absPath, mtimeMs: st.mtimeMs, size: st.size });
    }
  }

  if (staleFiles.length === 0) return;

  const cbmSymsByFile = loadCbmSymbolsByFile(handle, staleFiles.map((s) => s.file));
  const delFileFts = db.prepare('DELETE FROM files_fts WHERE rowid = ?');
  const delFileMeta = db.prepare('DELETE FROM file_meta WHERE id = ?');
  const insFileMeta = db.prepare('INSERT INTO file_meta (file, mtime_ms, size, sym_count, is_sentinel) VALUES (?, ?, ?, ?, 0)');
  const insFileFts = db.prepare('INSERT INTO files_fts (rowid, tokens) VALUES (?, ?)');

  const selSymIds = db.prepare('SELECT id FROM sym_chunks WHERE file = ?');
  const delSymFts = db.prepare('DELETE FROM symbols_fts WHERE rowid = ?');
  const delSymChunks = db.prepare('DELETE FROM sym_chunks WHERE file = ?');
  const insSymChunk = db.prepare(
    'INSERT INTO sym_chunks (file, symbol_name, symbol_label, qualified_name, start_line, end_line, is_sentinel) VALUES (?, ?, ?, ?, ?, ?, 0)'
  );
  const insSymFts = db.prepare('INSERT INTO symbols_fts (rowid, tokens) VALUES (?, ?)');

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const item of staleFiles) {
      if (item.prevId !== null) {
        delFileFts.run(item.prevId);
        delFileMeta.run(item.prevId);
      }
      for (const oldSym of selSymIds.all(item.file)) {
        delSymFts.run(oldSym.id);
      }
      delSymChunks.run(item.file);

      let raw = '';
      try {
        raw = readUtf8Bounded(item.absPath, item.size);
      } catch {
        raw = '';
      }
      const lines = raw ? raw.split(/\r?\n/) : [];
      const spans = cbmSymsByFile.get(item.file) || extractLightweightSymbolSpans(lines);

      const fileRow = insFileMeta.run(item.file, item.mtimeMs, item.size, spans.length);
      const fileTokens = buildTokenStream(tokenizeFn, `${item.file}\n${raw}`);
      insFileFts.run(fileRow.lastInsertRowid, fileTokens);

      for (const sp of spans) {
        const sLine = Math.max(1, Math.min(lines.length || 1, sp.startLine));
        const eLine = Math.max(sLine, Math.min(lines.length || 1, sp.endLine));
        const sliceText = lines.slice(sLine - 1, eLine).join('\n');
        const chunkTokens = buildTokenStream(tokenizeFn, `${sp.qn} ${sp.name}\n${sliceText}`);
        if (!chunkTokens) continue;
        const cRow = insSymChunk.run(item.file, sp.name, sp.label, sp.qn, sLine, eLine);
        insSymFts.run(cRow.lastInsertRowid, chunkTokens);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

function buildEphemeralHeadersDb(files, fileHeaders, tokenizeFn) {
  const DatabaseSync = getDatabaseSyncCtor();
  if (!DatabaseSync) return null;
  const db = new DatabaseSync(':memory:');
  initFtsSchema(db);
  ensurePaddingSentinels(db);
  const insFileMeta = db.prepare('INSERT INTO file_meta (file, mtime_ms, size, sym_count, is_sentinel) VALUES (?, 1, 1, 0, 0)');
  const insFileFts = db.prepare('INSERT INTO files_fts (rowid, tokens) VALUES (?, ?)');
  for (const file of files) {
    const hdr = fileHeaders instanceof Map
      ? String(fileHeaders.get(file) || '')
      : String(fileHeaders?.[file] || '');
    const tokStream = buildTokenStream(tokenizeFn, `${file}\n${hdr}`);
    const r = insFileMeta.run(file);
    insFileFts.run(r.lastInsertRowid, tokStream);
  }
  return db;
}

function sanitizeFtsTerm(term) {
  return String(term || '').replace(/"/g, '').trim();
}

/**
 * Queries homogeneous SQLite C-native FTS5 `files_fts` (document-level BM25) and `symbols_fts`
 * (AST function/class passage-level BM25), fusing file-level BM25 with Callan MaxP passage BM25
 * via unweighted Cormack RRF(k=60) when symbol passages exist while preserving exact file BM25 on
 * non-function modules (e.g. config/locale tables).
 */
export function querySqliteFtsChunks(projectRoot, queryTerms, files, tokenizeFn, opts = {}) {
  const empty = {
    rawByFile: new Map(),
    functionsByFile: new Map(),
    matchedTerms: new Map()
  };
  if (!Array.isArray(files) || files.length === 0 || !Array.isArray(queryTerms) || queryTerms.length === 0) {
    return empty;
  }

  const cleanTerms = [];
  const seenT = new Set();
  for (const item of queryTerms) {
    const t = sanitizeFtsTerm(typeof item === 'string' ? item : item?.term);
    if (!t || seenT.has(t)) continue;
    seenT.add(t);
    cleanTerms.push({
      term: t,
      isCjkGram: Boolean(typeof item === 'object' && item?.isCjkGram)
    });
    if (cleanTerms.length >= 64) break;
  }
  if (cleanTerms.length === 0) return empty;

  const hasSyntheticHeaders = Boolean(opts.fileHeaders);
  let ephemeralDb = null;
  let db = null;
  try {
    if (hasSyntheticHeaders || !projectRoot) {
      if (!hasSyntheticHeaders) return empty;
      ephemeralDb = buildEphemeralHeadersDb(files, opts.fileHeaders, tokenizeFn);
      db = ephemeralDb;
    } else {
      const repoHandle = openRepoFtsDb(projectRoot);
      if (!repoHandle) return empty;
      syncRepoFtsChunks(repoHandle.db, repoHandle.root, files, tokenizeFn, opts.handle || null);
      db = repoHandle.db;
    }
    if (!db) return empty;

    const fileSet = new Set(files);
    const matchExpr = cleanTerms.map((t) => `"${t.term}"`).join(' OR ');

    // 1. Homogeneous whole-file Okapi BM25 (`files_fts`)
    const fileRows = db.prepare(`
      SELECT
        m.file AS file,
        files_fts.tokens AS tokenText,
        -bm25(files_fts) AS score
      FROM files_fts
      JOIN file_meta m ON m.id = files_fts.rowid
      WHERE files_fts MATCH ? AND m.is_sentinel = 0
      ORDER BY bm25(files_fts) ASC, m.file ASC
      LIMIT 1500
    `).all(matchExpr);

    const rawByFile = new Map();
    const matchedTermsSetByFile = new Map();
    const nonGramTerms = cleanTerms.filter((t) => !t.isCjkGram).map((t) => t.term);

    for (const r of fileRows) {
      if (!fileSet.has(r.file)) continue;
      const score = Number(r.score || 0);
      if (!(score > 0)) continue;
      rawByFile.set(r.file, score);
      if (nonGramTerms.length > 0) {
        const padded = ` ${String(r.tokenText || '')} `;
        const hitList = [];
        for (const t of nonGramTerms) {
          if (padded.includes(` ${t} `)) {
            hitList.push(t);
            if (hitList.length >= 8) break;
          }
        }
        if (hitList.length > 0) matchedTermsSetByFile.set(r.file, hitList);
      }
    }

    // 2. Homogeneous AST symbol passage Okapi BM25 (`symbols_fts`) for function-level localization
    const functionsByFile = new Map();
    if (!hasSyntheticHeaders) {
      const symRows = db.prepare(`
        SELECT
          s.file AS file,
          s.symbol_name AS symbolName,
          s.symbol_label AS symbolLabel,
          s.qualified_name AS qualifiedName,
          s.start_line AS startLine,
          s.end_line AS endLine,
          -bm25(symbols_fts) AS score
        FROM symbols_fts
        JOIN sym_chunks s ON s.id = symbols_fts.rowid
        WHERE symbols_fts MATCH ? AND s.is_sentinel = 0
        ORDER BY bm25(symbols_fts) ASC, s.file ASC, s.start_line ASC
        LIMIT 2000
      `).all(matchExpr);

      const symMapByFile = new Map();
      for (const r of symRows) {
        if (!fileSet.has(r.file)) continue;
        const score = Number(r.score || 0);
        if (!(score > 0)) continue;
        let symMap = symMapByFile.get(r.file);
        if (!symMap) {
          symMap = new Map();
          symMapByFile.set(r.file, symMap);
        }
        const key = `${r.symbolName}:${r.startLine}`;
        const prev = symMap.get(key);
        if (!prev || score > prev.score) {
          symMap.set(key, {
            name: r.symbolName,
            label: r.symbolLabel,
            qn: r.qualifiedName,
            startLine: Number(r.startLine || 1),
            endLine: Number(r.endLine || 1),
            score
          });
        }
      }

      for (const [file, symMap] of symMapByFile.entries()) {
        const sortedSyms = [...symMap.values()].sort(
          (a, b) => b.score - a.score || a.startLine - b.startLine || a.name.localeCompare(b.name)
        );
        functionsByFile.set(file, sortedSyms);
        if (!rawByFile.has(file) && sortedSyms[0]) {
          rawByFile.set(file, sortedSyms[0].score);
        }
      }
    }

    return { rawByFile, functionsByFile, matchedTerms: matchedTermsSetByFile };
  } catch {
    return empty;
  } finally {
    if (ephemeralDb) {
      try { ephemeralDb.close(); } catch { /* ignore */ }
    }
  }
}

export function clearRepoFtsCacheDir() {
  closeAllFtsHandles();
  const baseDir = process.env.COCKPIT_FTS_CACHE_DIR
    || join(tmpdir(), `zoom-cockpit-fts-${CK_CACHE_SCHEMA}-${FTS_ENGINE_VERSION}`);
  try { rmSync(baseDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
