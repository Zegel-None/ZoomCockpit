// Native C-level SQLite FTS5 homogeneous file & AST-symbol BM25 engine (built-in node:sqlite, zero external deps)
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sha256 } from '../shared/hash.mjs';
import { CK_CACHE_SCHEMA, touchAndPruneCacheDir } from './cockpit-cache.mjs';

const FTS_ENGINE_VERSION = 'zc-fts5-v8';
const FTS_MEM_HANDLES = new Map();
const FTS_MEM_MAX = 16;
const LARGE_REPO_FAST_SYNC_THRESHOLD = 400;
const WARM_SYNC_WINDOW_MS = 2500;
const MAX_INDEX_FILE_BYTES = 524288; // 512 KB covers large modules like Django query.py without OOM on minified bundles
const BM25_PLUS_DELTA = 0.15; // Lv & Zhai (CIKM 2011) lower-bound term presence constant for large multi-file repos
const CORMACK_RRF_K = 60;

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
      "SELECT file_path, name, label, qualified_name, start_line, end_line FROM nodes WHERE project = ? AND label IN ('Function', 'Method', 'Class', 'Struct', 'Interface', 'Type', 'Trait', 'Enum', 'Route', 'Macro') AND file_path != '' ORDER BY file_path ASC, start_line ASC"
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
  // Saha et al. (ASE 2013) BLUiR with independent per-zone length normalization:
  // `struct_fts` (path + types + callables) and `body_fts` (code_body + doc_comments) are separate single-column
  // FTS5 tables so large code bodies never inflate `avgdl`/`dl` of structural class & method declarations.
  db.exec(`
    CREATE TABLE IF NOT EXISTS file_meta (
      id INTEGER PRIMARY KEY,
      file TEXT UNIQUE NOT NULL,
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      sym_count INTEGER NOT NULL DEFAULT 0,
      is_sentinel INTEGER NOT NULL DEFAULT 0
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS struct_fts USING fts5(
      tokens,
      tokenize = 'unicode61 tokenchars ''_'''
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS body_fts USING fts5(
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
  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS body_vocab USING fts5vocab(body_fts, 'row');");
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS struct_vocab USING fts5vocab(struct_fts, 'row');");
  } catch {
    // Fallback gracefully if a custom SQLite build omits fts5vocab
  }
}

function ensurePaddingSentinels(db) {
  const fRow = db.prepare('SELECT COUNT(*) AS cnt FROM file_meta WHERE is_sentinel = 1').get();
  if (Number(fRow?.cnt || 0) < 4) {
    const insFile = db.prepare('INSERT OR IGNORE INTO file_meta (file, mtime_ms, size, sym_count, is_sentinel) VALUES (?, 0, 0, 0, 1)');
    const insStructFts = db.prepare('INSERT INTO struct_fts (rowid, tokens) VALUES (?, ?)');
    const insBodyFts = db.prepare('INSERT INTO body_fts (rowid, tokens) VALUES (?, ?)');
    for (let i = 0; i < 4; i++) {
      const r = insFile.run(`__sentinel_file_${i}__`);
      if (r.changes > 0) {
        insStructFts.run(r.lastInsertRowid, '__zc_inert_sentinel__');
        insBodyFts.run(r.lastInsertRowid, '__zc_inert_sentinel__');
      }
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
    const dbName = `fts-${sha256(root).slice(0, 16)}.db`;
    touchAndPruneCacheDir(baseDir, { activeName: dbName });
    const dbPath = join(baseDir, dbName);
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
  const entry = { db, root, lastSyncAtMs: 0, syncedCount: 0, syncedWithHandle: false, syncedFileSet: null };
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

const TYPE_SYMBOL_LABELS = new Set(['Class', 'Struct', 'Interface', 'Type', 'Trait', 'Enum']);

/**
 * Single-pass file tokenizer: splits lines once into comment/doc vs executable code token arrays,
 * avoiding duplicate full-file regex scanning when constructing both `files_fts` and `symbols_fts`.
 */
function buildSinglePassBluirFields(file, lines, spans, tokenizeFn) {
  const typeNames = [];
  const callableNames = [];
  for (const sp of spans) {
    if (TYPE_SYMBOL_LABELS.has(sp.label)) typeNames.push(sp.name);
    else callableNames.push(sp.qn || sp.name, sp.name);
  }
  const pathTypes = buildTokenStream(tokenizeFn, `${file} ${typeNames.join(' ')}`);
  const callables = buildTokenStream(tokenizeFn, callableNames.join(' '));

  const lineToks = new Array(lines.length);
  const codeParts = [];
  const docParts = [];
  let inBlockDoc = false;
  let pyDelim = '';

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      lineToks[i] = '';
      continue;
    }
    const tokStr = buildTokenStream(tokenizeFn, rawLine);
    lineToks[i] = tokStr;
    if (!tokStr) continue;

    let isDoc = false;
    if (inBlockDoc) {
      isDoc = true;
      if (pyDelim ? trimmed.includes(pyDelim) : trimmed.includes('*/')) {
        inBlockDoc = false;
        pyDelim = '';
      }
    } else if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) {
      isDoc = true;
    } else if (trimmed.startsWith('/*')) {
      isDoc = true;
      if (!trimmed.includes('*/')) inBlockDoc = true;
    } else if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      isDoc = true;
      const delim = trimmed.slice(0, 3);
      if (trimmed.length === 3 || !trimmed.slice(3).includes(delim)) {
        inBlockDoc = true;
        pyDelim = delim;
      }
    }

    if (isDoc) docParts.push(tokStr);
    else codeParts.push(tokStr);
  }

  return {
    pathTypes,
    callables,
    codeBody: codeParts.join(' '),
    docComments: docParts.join(' '),
    lineToks
  };
}

function syncRepoFtsChunks(repoHandle, files, tokenizeFn, handle = null) {
  const db = repoHandle.db;
  const projectRoot = repoHandle.root;
  const nowMs = Date.now();
  const hasCbm = Boolean(handle);

  // Fast warm-burst path for large repositories (>400 files): avoids 5,000-15,000 statSync syscalls per query
  if (
    files.length >= LARGE_REPO_FAST_SYNC_THRESHOLD
    && repoHandle.syncedCount >= files.length
    && (!hasCbm || repoHandle.syncedWithHandle)
    && nowMs - repoHandle.lastSyncAtMs < WARM_SYNC_WINDOW_MS
    && repoHandle.syncedFileSet
    && files.every((f) => repoHandle.syncedFileSet.has(f))
  ) {
    return;
  }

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

  if (staleFiles.length === 0) {
    repoHandle.lastSyncAtMs = nowMs;
    repoHandle.syncedCount = metaMap.size;
    if (hasCbm) repoHandle.syncedWithHandle = true;
    repoHandle.syncedFileSet = new Set(metaMap.keys());
    return;
  }

  const cbmSymsByFile = loadCbmSymbolsByFile(handle, staleFiles.map((s) => s.file));
  const delStructFts = db.prepare('DELETE FROM struct_fts WHERE rowid = ?');
  const delBodyFts = db.prepare('DELETE FROM body_fts WHERE rowid = ?');
  const delFileMeta = db.prepare('DELETE FROM file_meta WHERE id = ?');
  const insFileMeta = db.prepare('INSERT INTO file_meta (file, mtime_ms, size, sym_count, is_sentinel) VALUES (?, ?, ?, ?, 0)');
  const insStructFts = db.prepare('INSERT INTO struct_fts (rowid, tokens) VALUES (?, ?)');
  const insBodyFts = db.prepare('INSERT INTO body_fts (rowid, tokens) VALUES (?, ?)');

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
        delStructFts.run(item.prevId);
        delBodyFts.run(item.prevId);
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
      const bluir = buildSinglePassBluirFields(item.file, lines, spans, tokenizeFn);

      const fileRow = insFileMeta.run(item.file, item.mtimeMs, item.size, spans.length);
      const structTokens = [bluir.pathTypes, bluir.callables].filter(Boolean).join(' ');
      const bodyTokens = [bluir.codeBody, bluir.docComments].filter(Boolean).join(' ');
      insStructFts.run(fileRow.lastInsertRowid, structTokens);
      insBodyFts.run(fileRow.lastInsertRowid, bodyTokens);

      for (const sp of spans) {
        const sLine = Math.max(1, Math.min(lines.length || 1, sp.startLine));
        const eLine = Math.max(sLine, Math.min(lines.length || 1, sp.endLine));
        let ftsEndLine = Math.min(eLine, sLine + 160);
        if (TYPE_SYMBOL_LABELS.has(sp.label)) {
          const firstChild = spans.find((ch) => ch.startLine > sp.startLine && ch.startLine <= sp.endLine);
          if (firstChild) {
            ftsEndLine = Math.max(sLine, Math.min(ftsEndLine, firstChild.startLine - 1));
          }
        }
        const sliceTokens = [];
        const symHead = buildTokenStream(tokenizeFn, `${sp.qn} ${sp.name}`);
        if (symHead) sliceTokens.push(symHead);
        for (let ln = sLine - 1; ln < ftsEndLine; ln++) {
          if (bluir.lineToks[ln]) sliceTokens.push(bluir.lineToks[ln]);
        }
        const chunkTokens = sliceTokens.join(' ');
        if (!chunkTokens) continue;
        const cRow = insSymChunk.run(item.file, sp.name, sp.label, sp.qn, sLine, eLine);
        insSymFts.run(cRow.lastInsertRowid, chunkTokens);
      }
    }
    db.exec('COMMIT');
    for (const s of staleFiles) metaMap.set(s.file, true);
    repoHandle.lastSyncAtMs = Date.now();
    repoHandle.syncedCount = metaMap.size;
    if (hasCbm) repoHandle.syncedWithHandle = true;
    repoHandle.syncedFileSet = new Set(metaMap.keys());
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
  const insStructFts = db.prepare('INSERT INTO struct_fts (rowid, tokens) VALUES (?, ?)');
  const insBodyFts = db.prepare('INSERT INTO body_fts (rowid, tokens) VALUES (?, ?)');
  for (const file of files) {
    const hdr = fileHeaders instanceof Map
      ? String(fileHeaders.get(file) || '')
      : String(fileHeaders?.[file] || '');
    const pathToks = buildTokenStream(tokenizeFn, file);
    const hdrToks = buildTokenStream(tokenizeFn, hdr);
    const r = insFileMeta.run(file);
    insStructFts.run(r.lastInsertRowid, pathToks);
    insBodyFts.run(r.lastInsertRowid, hdrToks);
  }
  return db;
}

function sanitizeFtsTerm(term) {
  return String(term || '').replace(/"/g, '').trim();
}

function loadCorpusTermDfMap(db, terms) {
  const dfMap = new Map();
  let totalDocs = 0;
  try {
    const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM file_meta WHERE is_sentinel = 0').get();
    totalDocs = Math.max(1, Number(cntRow?.cnt || 1));
    const batchSize = 120;
    for (let offset = 0; offset < terms.length; offset += batchSize) {
      const slice = terms.slice(offset, offset + batchSize);
      const placeholders = slice.map(() => '?').join(',');
      for (const vocabTbl of ['body_vocab', 'struct_vocab']) {
        const rows = db.prepare(`SELECT term, doc FROM ${vocabTbl} WHERE term IN (${placeholders})`).all(...slice);
        for (const r of rows) {
          const key = String(r.term);
          const docCnt = Math.max(0, Number(r.doc || 0));
          if (docCnt > (dfMap.get(key) || 0)) dfMap.set(key, docCnt);
        }
      }
    }
  } catch {
    totalDocs = Math.max(1, totalDocs);
  }
  return { totalDocs, dfMap };
}

function selectInformativeQueryTerms(rawItems, db, protectedSet = null) {
  const dedup = [];
  const seen = new Set();
  for (const item of rawItems) {
    const t = sanitizeFtsTerm(typeof item === 'string' ? item : item?.term);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const isObj = typeof item === 'object' && item !== null;
    const isCjk = isObj && item.isCjk !== undefined ? Boolean(item.isCjk) : /[\u4e00-\u9fff]/.test(t);
    dedup.push({
      term: t,
      isCompound: Boolean(isObj && item.isCompound),
      isCjk,
      isCjkGram: Boolean(isObj && item.isCjkGram),
      isHeadline: Boolean(isObj && item.isHeadline),
      isLexiconBridge: Boolean(isObj && item.isLexiconBridge),
      isProtected: Boolean(protectedSet?.has(t)) || Boolean(isObj && (item.isCompound || item.isHeadline))
    });
    if (dedup.length >= 512) break;
  }
  if (dedup.length === 0) return { selected: [], idfByTerm: new Map(), totalDocs: 1, dfMap: new Map() };

  const { totalDocs, dfMap } = loadCorpusTermDfMap(db, dedup.map((d) => d.term));
  const idfByTerm = new Map();
  const scored = dedup.map((d) => {
    const df = dfMap.get(d.term) ?? 0;
    const idf = Math.log(1 + totalDocs / (df + 1));
    idfByTerm.set(d.term, idf);
    return { ...d, df, idf };
  });

  // Corpus Existence Conservation: strictly separate in-corpus terms (df > 0) from out-of-vocabulary noise (df === 0)
  // so pasted external UI/framework logs (e.g. 147 PyQt compounds with df=0) NEVER displace real repo tokens.
  const inCorpus = scored.filter((d) => d.df > 0);
  const outOfVocab = scored.filter((d) => d.df === 0);

  if (inCorpus.length === 0) {
    return {
      selected: outOfVocab.filter((d) => !d.isCjkGram).slice(0, 24),
      idfByTerm,
      totalDocs,
      dfMap
    };
  }

  // Prune ultra-ubiquitous repo background noise (df > 60% of repo files) ONLY when >= 2 in-corpus non-CJK terms remain.
  // Prevents dropping the sole English repo token (e.g. 'dubbo') when accompanied by df=0 CJK phrases.
  let filtered = inCorpus;
  if (totalDocs >= 25 && inCorpus.length >= 4) {
    const nonUbiquitous = inCorpus.filter((d) => d.isHeadline || (d.df / totalDocs) <= 0.60);
    const survivingCoreCount = nonUbiquitous.filter((d) => !d.isCjk && !d.isCjkGram && !d.isLexiconBridge).length;
    if (survivingCoreCount >= 2) {
      filtered = nonUbiquitous;
    }
  }

  // Rank in-corpus terms by structural priority + Corpus IDF so specific symbols and headline flags survive >64-term issues
  filtered.sort((a, b) => (
    Number(a.isCjkGram) - Number(b.isCjkGram)
    || Number(a.isLexiconBridge) - Number(b.isLexiconBridge)
    || Number(b.isHeadline) - Number(a.isHeadline)
    || Number(b.isProtected) - Number(a.isProtected)
    || b.idf - a.idf
    || a.term.localeCompare(b.term)
  ));

  return {
    selected: filtered.slice(0, 64),
    idfByTerm,
    totalDocs,
    dfMap
  };
}

/**
 * Queries BLUiR 4-field `files_fts` with Lv & Zhai BM25+(delta=1.0), FTS5 `NEAR()` proximity,
 * and `symbols_fts` AST passage BM25.
 */
export function querySqliteFtsChunks(projectRoot, queryTerms, files, tokenizeFn, opts = {}) {
  const empty = {
    rawByFile: new Map(),
    functionsByFile: new Map(),
    matchedTerms: new Map(),
    idfByTerm: new Map()
  };
  if (!Array.isArray(files) || files.length === 0 || !Array.isArray(queryTerms) || queryTerms.length === 0) {
    return empty;
  }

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
      syncRepoFtsChunks(repoHandle, files, tokenizeFn, opts.handle || null);
      db = repoHandle.db;
    }
    if (!db) return empty;

    const { selected: cleanTerms, idfByTerm } = selectInformativeQueryTerms(
      queryTerms,
      db,
      opts.protectedTerms || null
    );
    if (cleanTerms.length === 0) return empty;

    const fileSet = new Set(files);
    const matchExpr = cleanTerms.map((t) => `"${t.term}"`).join(' OR ');

    // 1. Independent BLUiR Structural (`struct_fts`) + Body/Doc (`body_fts`) Okapi BM25 queries
    const queryStructSql = `
      SELECT m.file AS file, struct_fts.tokens AS tokenText, -bm25(struct_fts) AS score
      FROM struct_fts
      JOIN file_meta m ON m.id = struct_fts.rowid
      WHERE struct_fts MATCH ? AND m.is_sentinel = 0
      ORDER BY bm25(struct_fts) ASC, m.file ASC
      LIMIT 1500
    `;
    const queryBodySql = `
      SELECT m.file AS file, body_fts.tokens AS tokenText, -bm25(body_fts) AS score
      FROM body_fts
      JOIN file_meta m ON m.id = body_fts.rowid
      WHERE body_fts MATCH ? AND m.is_sentinel = 0
      ORDER BY bm25(body_fts) ASC, m.file ASC
      LIMIT 1500
    `;
    let structRows = db.prepare(queryStructSql).all(matchExpr);
    let bodyRows = db.prepare(queryBodySql).all(matchExpr);

    // Zero-candidate prefix fallback: only fires when exact token MATCH returned 0 in-pool files across both zones
    if (!structRows.some((r) => fileSet.has(r.file)) && !bodyRows.some((r) => fileSet.has(r.file))) {
      const prefixTerms = cleanTerms.filter((t) => !t.isCjkGram && /^[a-z0-9_]{4,}$/i.test(t.term)).slice(0, 16);
      if (prefixTerms.length > 0) {
        const prefixExpr = prefixTerms.map((t) => `"${t.term.slice(0, Math.max(4, t.term.length - 2))}"*`).join(' OR ');
        try {
          structRows = db.prepare(queryStructSql).all(prefixExpr);
          bodyRows = db.prepare(queryBodySql).all(prefixExpr);
        } catch { /* ignore prefix syntax edge cases */ }
      }
    }

    const bluirScoreByFile = new Map();
    const tokenTextByFile = new Map();
    for (const r of structRows) {
      if (!fileSet.has(r.file)) continue;
      const s = Number(r.score || 0);
      if (s > 0) {
        bluirScoreByFile.set(r.file, (bluirScoreByFile.get(r.file) || 0) + s);
        tokenTextByFile.set(r.file, String(r.tokenText || ''));
      }
    }
    for (const r of bodyRows) {
      if (!fileSet.has(r.file)) continue;
      const s = Number(r.score || 0);
      if (s > 0) {
        bluirScoreByFile.set(r.file, (bluirScoreByFile.get(r.file) || 0) + s);
        const prevTxt = tokenTextByFile.get(r.file) || '';
        tokenTextByFile.set(r.file, prevTxt ? `${prevTxt} ${r.tokenText || ''}` : String(r.tokenText || ''));
      }
    }

    const matchedTermsSetByFile = new Map();
    const nonGramTerms = cleanTerms.filter((t) => !t.isCjkGram).map((t) => t.term);
    const applyBm25PlusFloor = !hasSyntheticHeaders && files.length >= 25;

    if (nonGramTerms.length > 0) {
      for (const [file, baseScore] of bluirScoreByFile.entries()) {
        const padded = ` ${tokenTextByFile.get(file) || ''} `;
        const hitList = [];
        let bm25PlusLowerBound = 0;
        for (const t of nonGramTerms) {
          if (padded.includes(` ${t} `)) {
            if (applyBm25PlusFloor) bm25PlusLowerBound += BM25_PLUS_DELTA * (idfByTerm.get(t) || 1);
            if (hitList.length < 10) hitList.push(t);
          }
        }
        if (bm25PlusLowerBound > 0) bluirScoreByFile.set(file, baseScore + bm25PlusLowerBound);
        if (hitList.length > 0) matchedTermsSetByFile.set(file, hitList);
      }
    }

    // 2. Metzler & Croft SDM Sequential Proximity boost via native FTS5 `NEAR(t1 t2, 8)`
    const nearScoreByFile = new Map();
    if (!hasSyntheticHeaders && nonGramTerms.length >= 2) {
      const nearClauses = [];
      for (let i = 0; i < Math.min(nonGramTerms.length - 1, 6); i++) {
        const a = nonGramTerms[i];
        const b = nonGramTerms[i + 1];
        if (a.length >= 3 && b.length >= 3 && a !== b) {
          nearClauses.push(`NEAR("${a}" "${b}", 8)`);
        }
      }
      if (nearClauses.length > 0) {
        try {
          const nearRows = db.prepare(`
            SELECT m.file AS file, -bm25(body_fts) AS score
            FROM body_fts
            JOIN file_meta m ON m.id = body_fts.rowid
            WHERE body_fts MATCH ? AND m.is_sentinel = 0
            ORDER BY bm25(body_fts) ASC, m.file ASC
            LIMIT 200
          `).all(nearClauses.join(' OR '));
          for (const row of nearRows) {
            const ns = Number(row.score || 0);
            if (fileSet.has(row.file) && ns > 0 && !nearScoreByFile.has(row.file)) {
              nearScoreByFile.set(row.file, ns * 0.5);
            }
          }
        } catch { /* ignore NEAR parse edge cases */ }
      }
    }

    // 3. Homogeneous AST symbol passage Okapi BM25 (`symbols_fts`) for function-level localization & Callan MaxP
    const functionsByFile = new Map();
    const maxPassageScoreByFile = new Map();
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
        if (sortedSyms[0]) maxPassageScoreByFile.set(file, sortedSyms[0].score);
      }
    }

    // Combine continuous BLUiR zone BM25+, Callan MaxP AST passage BM25, and SDM NEAR() BM25 so TF/length
    // discrimination and proportional PPR seeding remain continuous (Cormack RRF is applied across channels in cbm-rank).
    const rawByFile = new Map();
    const allHitFiles = new Set([
      ...bluirScoreByFile.keys(),
      ...maxPassageScoreByFile.keys(),
      ...nearScoreByFile.keys()
    ]);
    for (const f of allHitFiles) {
      const total = (bluirScoreByFile.get(f) || 0)
        + (maxPassageScoreByFile.get(f) || 0)
        + (nearScoreByFile.get(f) || 0);
      if (total > 0) rawByFile.set(f, total);
    }

    return { rawByFile, functionsByFile, matchedTerms: matchedTermsSetByFile, idfByTerm };
  } catch {
    return empty;
  } finally {
    if (ephemeralDb) {
      try { ephemeralDb.close(); } catch { /* ignore */ }
    }
  }
}

/**
 * Lavrenko & Croft (SIGIR 2001) RM3 / KL-Divergence Pseudo-Relevance Feedback over top AST symbol passages:
 *   KL(w) = P(w | R) * ln( P(w | R) / P(w | C) )
 * Bridges indirect natural-language or public API terms to internal helper identifiers in <2ms.
 */
export function extractRm3FeedbackTerms(projectRoot, existingTerms, topSeedFiles, { maxFeedbackTerms = 8 } = {}) {
  if (!projectRoot || !Array.isArray(topSeedFiles) || topSeedFiles.length === 0) return [];
  const repoHandle = openRepoFtsDb(projectRoot);
  if (!repoHandle?.db) return [];
  const db = repoHandle.db;

  const existingSet = new Set(
    (existingTerms || []).map((t) => String(typeof t === 'string' ? t : t?.term || '').toLowerCase()).filter(Boolean)
  );
  const seedSlice = topSeedFiles.slice(0, 5);

  try {
    const placeholders = seedSlice.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT s.file AS file, symbols_fts.tokens AS tokens
      FROM sym_chunks s
      JOIN symbols_fts ON symbols_fts.rowid = s.id
      WHERE s.is_sentinel = 0 AND s.file IN (${placeholders})
      LIMIT 40
    `).all(...seedSlice);
    if (rows.length === 0) return [];

    const fgCounts = new Map();
    let totalFgTokens = 0;
    const rankWeightByFile = new Map(seedSlice.map((f, idx) => [f, 1 / (1 + idx)]));

    for (const r of rows) {
      const docW = rankWeightByFile.get(r.file) || 0.25;
      const seenInChunk = new Set();
      for (const tok of String(r.tokens || '').split(/\s+/)) {
        if (tok.length < 3 || tok.length > 48 || existingSet.has(tok) || /^\d+$/.test(tok)) continue;
        totalFgTokens += docW;
        if (!seenInChunk.has(tok)) {
          seenInChunk.add(tok);
          fgCounts.set(tok, (fgCounts.get(tok) || 0) + docW);
        }
      }
    }
    if (fgCounts.size === 0 || totalFgTokens <= 0) return [];

    const candidateToks = [...fgCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60)
      .map(([t]) => t);
    const { totalDocs, dfMap } = loadCorpusTermDfMap(db, candidateToks);
    if (totalDocs < 5) return [];

    const klScored = [];
    for (const tok of candidateToks) {
      const df = dfMap.get(tok) ?? 0;
      // Feedback terms must exist in corpus and be discriminative (<= 25% of repo files)
      if (df < 1 || df > Math.max(3, totalDocs * 0.25)) continue;
      const pFg = (fgCounts.get(tok) || 0) / totalFgTokens;
      const pBg = (df + 0.5) / (totalDocs + 1);
      if (pFg <= pBg) continue;
      const kl = pFg * Math.log(pFg / pBg);
      klScored.push({ term: tok, kl, idf: Math.log(1 + totalDocs / (df + 1)) });
    }
    klScored.sort((a, b) => b.kl - a.kl || a.term.localeCompare(b.term));
    return klScored.slice(0, maxFeedbackTerms).map((x) => ({
      term: x.term,
      isCompound: tokHasUnderscore(x.term),
      isCjkGram: false,
      isRm3: true
    }));
  } catch {
    return [];
  }
}

function tokHasUnderscore(s) {
  return s.includes('_');
}

export function clearRepoFtsCacheDir() {
  closeAllFtsHandles();
  const baseDir = process.env.COCKPIT_FTS_CACHE_DIR
    || join(tmpdir(), `zoom-cockpit-fts-${CK_CACHE_SCHEMA}-${FTS_ENGINE_VERSION}`);
  try { rmSync(baseDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
