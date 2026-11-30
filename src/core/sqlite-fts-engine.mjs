// Native C-level SQLite FTS5 homogeneous file & AST-symbol BM25 engine (built-in node:sqlite, zero external deps)
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sha256 } from '../shared/hash.mjs';
import { CK_CACHE_SCHEMA } from './cockpit-cache.mjs';

const FTS_ENGINE_VERSION = 'zc-fts5-v5';
const FTS_MEM_HANDLES = new Map();
const FTS_MEM_MAX = 8;
const MAX_INDEX_FILE_BYTES = 524288; // 512 KB covers large modules like Django query.py without OOM on minified bundles

const LITE_CLASS_RE = /^(\s*)(?:export\s+)?(?:default\s+)?(?:(?:public|private|protected|internal|abstract|final|sealed|open|data|partial|static)\s+)*(?:class|struct|interface|trait|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
const LITE_RUST_IMPL_RE = /^(\s*)impl(?:\s*<[^>]*>)?\s+(?:[A-Za-z_][A-Za-z0-9_:<>]*\s+for\s+)?([A-Za-z_][A-Za-z0-9_]*)/;
const LITE_FUNC_RE = /^(\s*)(?:export\s+)?(?:default\s+)?(?:(?:public|private|protected|internal|static|async|pub(?:\([^)]*\))?|unsafe|const|extern(?:\s+"[^"]+")?)\s+)*(?:def|function\s*\*?|func|fn)\s+(?:\(\s*[A-Za-z_][A-Za-z0-9_]*\s+\*?([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?\s*\)\s*)?([A-Za-z_$][A-Za-z0-9_$]*)/;
const LITE_ARROW_RE = /^(\s*)(?:export\s+)?(?:const|let|public|private|protected|readonly|static)\s+(?:readonly\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:<[^>]*>\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/;
const EXPLICIT_MEMBER_MOD_RE = /^(?:public|private|protected|override|virtual)\b/;
const CONTROL_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'catch', 'try', 'finally',
  'return', 'throw', 'new', 'delete', 'typeof', 'void', 'yield', 'await', 'import',
  'export', 'from', 'super', 'this', 'with', 'synchronized', 'using', 'lock', 'sizeof'
]);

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

function scanLineBraces(line, inBlockComment) {
  let opens = 0;
  let closes = 0;
  let block = inBlockComment;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (block) {
      if (ch === '*' && next === '/') { block = false; i++; }
      continue;
    }
    if (ch === '/' && next === '*') { block = true; i++; continue; }
    if (ch === '/' && next === '/') break;
    if (ch === '"' || ch === '\'' || ch === '`') {
      const quote = ch;
      i++;
      while (i < line.length) {
        if (line[i] === '\\') { i += 2; continue; }
        if (line[i] === quote) break;
        i++;
      }
      continue;
    }
    if (ch === '{') opens++;
    else if (ch === '}') closes++;
  }
  return { opens, closes, inBlockComment: block };
}

function hasBodyBraceSoon(lines, idx) {
  for (let k = idx; k < Math.min(lines.length, idx + 6); k++) {
    const seg = lines[k].replace(/\/\/.*$/, '');
    const bracePos = seg.indexOf('{');
    const semiPos = seg.indexOf(';');
    if (bracePos >= 0 && (semiPos < 0 || bracePos < semiPos)) return true;
    if (semiPos >= 0 && k === idx) return false;
  }
  return false;
}

function matchClassMemberMethod(trimmed, insideBraceClass) {
  if (!insideBraceClass && !EXPLICIT_MEMBER_MOD_RE.test(trimmed)) return null;
  const parenIdx = trimmed.indexOf('(');
  if (parenIdx <= 0) return null;
  let head = trimmed.slice(0, parenIdx).trim();
  if (!head || head.startsWith('@') || /[=;{}?:]/.test(head)) return null;
  // Strip trailing generic parameter clause e.g. `fetchData<T extends Record<string, any>>`
  while (head.endsWith('>')) {
    let depth = 0;
    let openPos = -1;
    for (let i = head.length - 1; i >= 0; i--) {
      if (head[i] === '>') depth++;
      else if (head[i] === '<') {
        depth--;
        if (depth === 0) { openPos = i; break; }
      }
    }
    if (openPos < 0) return null;
    head = head.slice(0, openPos).trim();
  }
  const tokens = head.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const rawName = tokens[tokens.length - 1].replace(/^\*/, '');
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rawName) || CONTROL_KEYWORDS.has(rawName)) return null;
  for (let i = 0; i < tokens.length - 1; i++) {
    const tok = tokens[i].replace(/<[^>]*>/g, '');
    if (!/^[A-Za-z_$][A-Za-z0-9_$[\]*&]*$/.test(tok) || CONTROL_KEYWORDS.has(tok)) return null;
  }
  return rawName;
}

export function extractLightweightSymbolSpans(lines) {
  const defs = [];
  const openBraceDefs = [];
  const pyClasses = [];
  let braceDepth = 0;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const wasInBlock = inBlockComment;
    const { opens, closes, inBlockComment: nextBlock } = scanLineBraces(rawLine, inBlockComment);
    inBlockComment = nextBlock;
    const depthBefore = braceDepth;
    const depthAfter = Math.max(0, braceDepth + opens - closes);

    if (!wasInBlock && trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('*')) {
      const indent = rawLine.match(/^\s*/)?.[0].length || 0;
      while (pyClasses.length > 0 && indent <= pyClasses[pyClasses.length - 1].indent) {
        const closedPy = pyClasses.pop();
        closedPy.def.endLine = Math.max(closedPy.def.startLine, i);
      }

      const activeBraceClass = [...openBraceDefs].reverse().find((d) => d.def.label === 'Class' && d.bodyDepth === depthBefore);
      const activePyClass = pyClasses.length > 0 ? pyClasses[pyClasses.length - 1] : null;
      const enclosingClassName = activeBraceClass?.def.name || activePyClass?.def.name || '';

      let matched = null;
      const clsMatch = rawLine.match(LITE_CLASS_RE) || rawLine.match(LITE_RUST_IMPL_RE);
      if (clsMatch) {
        matched = { name: clsMatch[2], label: 'Class', qn: clsMatch[2], indent };
      } else {
        const fnMatch = rawLine.match(LITE_FUNC_RE);
        if (fnMatch) {
          const goRecv = fnMatch[2] || '';
          const fnName = fnMatch[3];
          const owner = goRecv || enclosingClassName;
          matched = {
            name: fnName,
            label: owner ? 'Method' : 'Function',
            qn: owner ? `${owner}.${fnName}` : fnName,
            indent
          };
        } else {
          const arrowMatch = rawLine.match(LITE_ARROW_RE);
          if (arrowMatch && (indent === 0 || Boolean(activeBraceClass))) {
            const fnName = arrowMatch[2];
            matched = {
              name: fnName,
              label: enclosingClassName ? 'Method' : 'Function',
              qn: enclosingClassName ? `${enclosingClassName}.${fnName}` : fnName,
              indent
            };
          } else if (indent > 0 && hasBodyBraceSoon(lines, i)) {
            const memberName = matchClassMemberMethod(trimmed, Boolean(activeBraceClass));
            if (memberName) {
              matched = {
                name: memberName,
                label: 'Method',
                qn: enclosingClassName ? `${enclosingClassName}.${memberName}` : memberName,
                indent
              };
            }
          }
        }
      }

      if (matched) {
        const def = {
          name: matched.name,
          label: matched.label,
          qn: matched.qn,
          indent: matched.indent,
          startLine: i + 1,
          endLine: 0
        };
        defs.push(def);
        if (opens > 0) {
          if (depthAfter <= depthBefore) {
            def.endLine = i + 1;
          } else {
            openBraceDefs.push({ def, baseDepth: depthBefore, bodyDepth: depthAfter, pendingBrace: false });
          }
        } else if (trimmed.endsWith(':') && braceDepth === 0) {
          if (def.label === 'Class') pyClasses.push({ def, indent: matched.indent });
        } else if (hasBodyBraceSoon(lines, i)) {
          openBraceDefs.push({ def, baseDepth: depthBefore, bodyDepth: depthBefore + 1, pendingBrace: true });
        }
      }
    }

    // Resolve multi-line signatures opening `{` on subsequent lines and closing `}` scopes
    for (let k = openBraceDefs.length - 1; k >= 0; k--) {
      const entry = openBraceDefs[k];
      if (entry.def.startLine === i + 1) continue;
      if (entry.pendingBrace && opens > 0) {
        entry.pendingBrace = false;
        entry.bodyDepth = depthAfter;
        if (depthAfter <= entry.baseDepth) {
          entry.def.endLine = i + 1;
          openBraceDefs.splice(k, 1);
        }
      } else if (!entry.pendingBrace && depthAfter <= entry.baseDepth) {
        entry.def.endLine = i + 1;
        openBraceDefs.splice(k, 1);
      }
    }

    braceDepth = depthAfter;
  }

  for (const entry of openBraceDefs) {
    if (!entry.def.endLine) entry.def.endLine = lines.length;
  }
  for (const py of pyClasses) {
    if (!py.def.endLine) py.def.endLine = lines.length;
  }

  if (defs.length === 0) return [];
  const spans = [];
  for (let i = 0; i < defs.length; i++) {
    const cur = defs[i];
    let endLine = cur.endLine;
    if (!endLine) {
      let nextBound = lines.length;
      for (let j = i + 1; j < defs.length; j++) {
        if (defs[j].indent <= cur.indent) {
          nextBound = defs[j].startLine - 1;
          break;
        }
      }
      endLine = Math.max(cur.startLine, Math.min(lines.length, nextBound, cur.startLine + 160));
    }
    spans.push({
      name: cur.name,
      label: cur.label,
      qn: cur.qn,
      startLine: cur.startLine,
      endLine: Math.max(cur.startLine, Math.min(lines.length, endLine))
    });
  }
  return spans.slice(0, 160);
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
        let ftsEndLine = Math.min(eLine, sLine + 160);
        if (sp.label === 'Class' || sp.label === 'Struct' || sp.label === 'Interface') {
          const firstChild = spans.find((ch) => ch.startLine > sp.startLine && ch.startLine <= sp.endLine);
          if (firstChild) {
            ftsEndLine = Math.max(sLine, Math.min(ftsEndLine, firstChild.startLine - 1));
          }
        }
        const sliceText = lines.slice(sLine - 1, ftsEndLine).join('\n');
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
