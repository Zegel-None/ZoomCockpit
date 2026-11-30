// 双粒标识符切词 + 规则化查询结构抽取 + 全文 Okapi BM25 检索内核（零模型零依赖，<= 320 行）
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BODY_CACHE = new Map();
const BODY_CACHE_MAX = 4096;
const MAX_BODY_BYTES = 65536;
const MAX_QUERY_TERMS = 80;

export const BODY_STOP_WORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'and', 'or', 'for', 'in', 'on', 'at', 'by',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that',
  'these', 'those', 'as', 'with', 'from', 'into', 'onto', 'about', 'after', 'before',
  'between', 'under', 'over', 'through', 'during', 'without', 'within', 'not', 'no',
  'nor', 'but', 'if', 'else', 'then', 'than', 'when', 'while', 'where', 'which',
  'who', 'whom', 'whose', 'what', 'why', 'how', 'can', 'could', 'should', 'would',
  'may', 'might', 'must', 'shall', 'will', 'do', 'does', 'did', 'done', 'have',
  'has', 'had', 'having', 'fix', 'feat', 'add', 'update', 'change', 'make', 'use',
  'using', 'used', 'also', 'just', 'only', 'very', 'more', 'most', 'some', 'any',
  'all', 'each', 'every', 'both', 'few', 'many', 'much', 'other', 'another', 'such',
  'same', 'own', 'too', 'here', 'there', 'their', 'they', 'them', 'we', 'our',
  'you', 'your', 'my', 'me', 'he', 'she', 'his', 'her', 'because', 'since', 'until',
  'unless', 'though', 'although', 'however', 'instead', 'already', 'still', 'yet',
  'now', 'see', 'note', 'example', 'issue', 'problem', 'following', 'currently',
  'expected', 'actual', 'behavior', 'reproduce', 'steps', 'version', 'please', 'thanks'
]);

const GENERIC_BASENAMES = new Set([
  '__init__.py', 'index.js', 'index.ts', 'index.mjs', 'index.cjs', 'index.tsx',
  'main.py', 'main.go', 'main.rs', 'main.ts', 'main.js', 'mod.rs', 'lib.rs',
  'setup.py', 'conftest.py', 'utils.py', 'util.py', 'types.ts', 'types.py',
  'common.py', 'helpers.py', 'base.py', 'init.py', 'app.py', 'config.py'
]);

const CODE_EXT_SET = new Set([
  'py', 'pyi', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'mts', 'cts',
  'go', 'rs', 'java', 'kt', 'rb', 'php', 'cs', 'c', 'cc', 'cpp', 'h', 'hpp', 'swift', 'scala'
]);

const DEF_SYMBOL_RE = /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:async\s+)?(?:def|class|function|func|fn|struct|interface|type|enum|trait|protocol|module|const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs)$/i;

function splitSubwords(raw) {
  const cleaned = raw.replace(/^_+|_+$/g, '');
  if (!cleaned) return [];
  const expanded = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const parts = expanded.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return parts.map((p) => p.toLowerCase());
}

export function isCompoundIdentifier(raw) {
  if (!raw || raw.length < 3) return false;
  if (/[A-Za-z0-9]_[A-Za-z0-9]/.test(raw)) return true;
  if (/[a-z][A-Z]/.test(raw)) return true;
  if (/[A-Z]{2,}[a-z]/.test(raw)) return true;
  return false;
}

export function tokenizeDualText(rawText, { includeCjkGrams = false, keepMeta = false } = {}) {
  const text = String(rawText || '');
  const out = [];
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*|[\u4e00-\u9fff]+/g)) {
    const raw = m[0];
    if (raw.charCodeAt(0) > 127) {
      out.push(keepMeta ? { term: raw, isCompound: false, isCjkGram: false } : raw);
      if (includeCjkGrams && raw.length >= 4) {
        for (let i = 0; i <= raw.length - 2; i++) {
          const gram = raw.slice(i, i + 2);
          out.push(keepMeta ? { term: gram, isCompound: false, isCjkGram: true } : gram);
        }
      }
      continue;
    }
    const low = raw.toLowerCase();
    const compound = isCompoundIdentifier(raw);
    if (low.length >= 2 && !BODY_STOP_WORDS.has(low)) {
      out.push(keepMeta ? { term: low, isCompound: compound, isCjkGram: false } : low);
    }
    if (compound) {
      const subs = splitSubwords(raw);
      for (const sub of subs) {
        if (sub.length >= 2 && sub !== low && !BODY_STOP_WORDS.has(sub)) {
          out.push(keepMeta ? { term: sub, isCompound: false, isCjkGram: false } : sub);
        }
      }
    }
  }
  return out;
}

function normalizeCandidatePath(rawPath) {
  let p = String(rawPath || '').trim().replace(/\\/g, '/');
  p = p.replace(/^[A-Za-z]:\//, '').replace(/^\/+/, '').replace(/^\.\//, '');
  if (/^[ab]\//.test(p) && p.indexOf('/', 2) > 0) p = p.slice(2);
  if (!p || p.includes('..') || /(?:^|\/)(?:site-packages|dist-packages|node_modules|usr\/lib|lib\/python\d)/i.test(p)) {
    return '';
  }
  return p;
}

export function extractQuerySignals(query) {
  const raw = String(query || '');
  const explicitPaths = new Set();
  const stackFiles = new Set();
  const basenames = new Set();
  const entityWhole = new Set();
  const entitySub = new Set();

  const recordEntity = (ident) => {
    const low = ident.toLowerCase();
    if (low.length >= 2 && !BODY_STOP_WORDS.has(low)) entityWhole.add(low);
    if (isCompoundIdentifier(ident)) {
      for (const sub of splitSubwords(ident)) {
        if (sub.length >= 2 && sub !== low && !BODY_STOP_WORDS.has(sub)) entitySub.add(sub);
      }
    }
  };

  for (const m of raw.matchAll(/File\s+"([^"\n]+\.[A-Za-z0-9]{1,8})"(?:,\s*line\s+\d+)?/g)) {
    const norm = normalizeCandidatePath(m[1]);
    if (norm) stackFiles.add(norm.toLowerCase());
  }
  for (const m of raw.matchAll(/(?:at\s+[^\n(]*\(|^|[\s"'`(])([A-Za-z0-9_./\\-]+\.(?:py|pyi|js|mjs|cjs|ts|tsx|jsx|go|rs|java|kt|rb|php|cs|c|cc|cpp|h|hpp)):(\d+)(?::\d+)?/gm)) {
    const norm = normalizeCandidatePath(m[1]);
    if (norm) stackFiles.add(norm.toLowerCase());
  }

  for (const m of raw.matchAll(/(?:^|[\s"'`(\[=:,])((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.([A-Za-z0-9]{1,8}))(?=[\s"'`)\],:;]|$)/g)) {
    const idx = m.index ?? 0;
    const prefix = raw.slice(Math.max(0, idx - 8), idx + 2);
    if (/https?:\/\/?$/i.test(prefix)) continue;
    if (!CODE_EXT_SET.has(m[2].toLowerCase())) continue;
    const norm = normalizeCandidatePath(m[1]);
    if (norm) explicitPaths.add(norm.toLowerCase());
  }

  for (const m of raw.matchAll(/\b([A-Za-z0-9_.-]+\.([A-Za-z0-9]{1,8}))\b/g)) {
    const ext = m[2].toLowerCase();
    if (!CODE_EXT_SET.has(ext)) continue;
    const base = m[1].toLowerCase();
    if (!GENERIC_BASENAMES.has(base) && base.length >= 5) basenames.add(base);
  }

  for (const m of raw.matchAll(/`([^`\n]{2,140})`/g)) {
    for (const id of m[1].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
      if (id[0].length >= 3 && !CODE_EXT_SET.has(id[0].toLowerCase())) recordEntity(id[0]);
    }
  }
  for (const m of raw.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*(?:(?:\.|::)[A-Za-z_][A-Za-z0-9_]*)+)\b/g)) {
    const parts = m[1].split(/\.|::/);
    if (parts.length === 2 && CODE_EXT_SET.has(parts[1].toLowerCase())) continue;
    for (const part of parts) {
      if (part.length >= 3) recordEntity(part);
    }
  }
  for (const m of raw.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*\b/g)) {
    if (isCompoundIdentifier(m[0]) || /^[A-Z][A-Za-z0-9]*(?:Error|Exception|Warning)$/.test(m[0])) {
      recordEntity(m[0]);
    }
  }

  const hasStackTrace = /Traceback \(most recent call last\):/i.test(raw)
    || /^\s+at\s+\S+\s+\([^)]+:\d+/m.test(raw)
    || stackFiles.size >= 2;

  return {
    explicitPaths: [...explicitPaths],
    stackFiles: [...stackFiles],
    basenames: [...basenames],
    entityWhole,
    entitySub,
    hasStackTrace
  };
}

function extractBlockDocHeader(lines, startIdx) {
  const first = lines[startIdx].trim();
  const isPy = first.startsWith('"""') || first.startsWith("'''");
  const delim = isPy ? first.slice(0, 3) : '*/';
  const head = (isPy ? first.slice(3) : first.replace(/^\/\*+\s*/, '')).replace(/\*+\/$/, '').trim();
  if (isPy && first.length > 3 && first.endsWith(delim)) return first.slice(3, -3).trim();
  if (!isPy && first.includes('*/')) return head;
  const out = head ? [head] : [];
  for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 10); i++) {
    const t = lines[i].trim();
    if (t.includes(delim)) {
      const pre = t.slice(0, t.indexOf(delim)).replace(/^\*\s?/, '').trim();
      if (pre) out.push(pre);
      break;
    }
    const clean = t.replace(/^\*\s?/, '').trim();
    if (clean) out.push(clean);
  }
  return out.slice(0, 5).join(' ');
}

export function extractHeaderCommentText(lines) {
  const out = [];
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const t = lines[i].trim();
    if (i === 0 && t.startsWith('#!')) continue;
    if (out.length === 0 && (t.startsWith('# -*-') || t.startsWith('# coding') || t === '')) continue;
    if (t.startsWith('//') || t.startsWith('#')) {
      out.push(t.replace(/^(?:\/\/+|#+)\s*/, ''));
      if (out.length >= 5) break;
    } else if (out.length === 0 && (t.startsWith('/*') || t.startsWith('"""') || t.startsWith("'''"))) {
      return extractBlockDocHeader(lines, i);
    } else {
      break;
    }
  }
  return out.join(' ');
}

function readBoundedUtf8(absPath, size, maxBytes = MAX_BODY_BYTES) {
  if (size <= maxBytes) return readFileSync(absPath, 'utf8');
  const fd = openSync(absPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function countTokensMap(tokens) {
  const tf = new Map();
  for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
  return tf;
}

export function readCachedBodyDoc(absPath, maxBytes = MAX_BODY_BYTES) {
  let mtimeMs = 0;
  let size = 0;
  try {
    const st = statSync(absPath);
    mtimeMs = st.mtimeMs;
    size = st.size;
  } catch {
    return { header: '', headerTf: new Map(), symbolTf: new Map(), bodyTf: new Map(), bodyLen: 1 };
  }
  const cached = BODY_CACHE.get(absPath);
  if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached;

  let raw = '';
  try {
    raw = readBoundedUtf8(absPath, size, maxBytes);
  } catch {
    raw = '';
  }
  const header = extractHeaderCommentText(raw.split(/\r?\n/, 16));
  const headerTf = countTokensMap(tokenizeDualText(header, { includeCjkGrams: false }));
  const defNames = [];
  DEF_SYMBOL_RE.lastIndex = 0;
  let dm;
  while ((dm = DEF_SYMBOL_RE.exec(raw)) !== null) defNames.push(dm[1]);
  const symbolTf = countTokensMap(tokenizeDualText(defNames.join(' '), { includeCjkGrams: false }));
  const bodyTokens = tokenizeDualText(raw, { includeCjkGrams: false });
  const bodyTf = countTokensMap(bodyTokens);
  const entry = {
    mtimeMs,
    size,
    header: header.toLowerCase(),
    headerTf,
    symbolTf,
    bodyTf,
    bodyLen: Math.max(1, bodyTokens.length)
  };
  if (!BODY_CACHE.has(absPath) && BODY_CACHE.size >= BODY_CACHE_MAX) {
    const oldest = BODY_CACHE.keys().next().value;
    if (oldest !== undefined) BODY_CACHE.delete(oldest);
  }
  BODY_CACHE.set(absPath, entry);
  return entry;
}

function buildWeightedQueryTerms(query, signals) {
  const tokens = tokenizeDualText(query, { includeCjkGrams: true, keepMeta: true });
  const freq = new Map();
  for (const item of tokens) {
    const prev = freq.get(item.term);
    if (!prev) {
      freq.set(item.term, { term: item.term, count: 1, isCompound: item.isCompound, isCjkGram: item.isCjkGram });
    } else {
      prev.count++;
      if (item.isCompound) prev.isCompound = true;
      if (!item.isCjkGram) prev.isCjkGram = false;
    }
  }
  const hasEntities = signals.entityWhole.size > 0;
  const list = [];
  for (const rec of freq.values()) {
    const qtfW = Math.min(2.2, 1 + 0.5 * Math.log1p(rec.count - 1));
    const compoundW = rec.isCompound ? 1.35 : 1.0;
    const entityW = !hasEntities
      ? 1.0
      : (signals.entityWhole.has(rec.term) ? 1.55 : (signals.entitySub.has(rec.term) ? 1.2 : 1.0));
    const cjkW = rec.isCjkGram ? 0.25 : 1.0;
    list.push({
      term: rec.term,
      isCjkGram: rec.isCjkGram,
      isCompound: rec.isCompound,
      qWeight: qtfW * compoundW * entityW * cjkW
    });
  }
  list.sort((a, b) => b.qWeight - a.qWeight || a.term.localeCompare(b.term));
  return list.slice(0, MAX_QUERY_TERMS);
}

function resolveDocForFile(projectRoot, file, fileHeaders) {
  if (fileHeaders instanceof Map && fileHeaders.has(file)) {
    const h = String(fileHeaders.get(file) || '');
    return { header: h.toLowerCase(), headerTf: countTokensMap(tokenizeDualText(h)), symbolTf: new Map(), bodyTf: new Map(), bodyLen: 1 };
  }
  if (fileHeaders && typeof fileHeaders === 'object' && Object.hasOwn(fileHeaders, file)) {
    const h = String(fileHeaders[file] || '');
    return { header: h.toLowerCase(), headerTf: countTokensMap(tokenizeDualText(h)), symbolTf: new Map(), bodyTf: new Map(), bodyLen: 1 };
  }
  return projectRoot
    ? readCachedBodyDoc(join(projectRoot, file))
    : { header: '', headerTf: new Map(), symbolTf: new Map(), bodyTf: new Map(), bodyLen: 1 };
}

function computeStructuredPathBonus(lowerFile, signals, intent, scale) {
  const isTest = TEST_FILE_RE.test(lowerFile);
  const tracePenalty = (intent === 'trace' && isTest) ? 0.45 : 1.0;
  for (const p of signals.explicitPaths) {
    if (lowerFile === p || lowerFile.endsWith(`/${p}`)) return 3.2 * scale * tracePenalty;
  }
  for (const p of signals.stackFiles) {
    if (lowerFile === p || lowerFile.endsWith(`/${p}`)) return 2.4 * scale * tracePenalty;
  }
  const slash = lowerFile.lastIndexOf('/');
  const base = slash >= 0 ? lowerFile.slice(slash + 1) : lowerFile;
  if (signals.basenames.includes(base)) return 1.0 * scale * tracePenalty;
  return 0;
}

export function scoreBodyBm25(projectRoot, query, files, opts = {}) {
  const signals = opts.signals || extractQuerySignals(query);
  const terms = buildWeightedQueryTerms(query, signals);
  const totalFiles = files.length;
  if (totalFiles === 0 || (terms.length === 0 && signals.explicitPaths.length === 0 && signals.stackFiles.length === 0)) {
    return { scores: new Map(), rawByFile: new Map(), ranked: [], matchedTerms: new Map(), signals, maxRaw: 0, termCount: terms.length };
  }

  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;
  const ftsByTerm = opts.ftsByTerm || null;
  const intent = opts.intent || 'explore';

  const docs = files.map((file) => {
    const doc = resolveDocForFile(projectRoot, file, opts.fileHeaders);
    const pathTf = countTokensMap(tokenizeDualText(file));
    return { file, lowerFile: file.toLowerCase(), pathTf, ...doc };
  });

  const bodyLenSum = docs.reduce((acc, d) => acc + d.bodyLen, 0);
  const avgBodyLen = Math.max(1, bodyLenSum / docs.length);
  const k1 = 1.5;
  const b = 0.75;

  const rawScore = new Map();
  const matchedTerms = new Map();

  for (const t of terms) {
    const ftsRanks = ftsByTerm ? ftsByTerm.get(t.term) : null;
    const hits = [];
    for (const d of docs) {
      const ftsR = ftsRanks ? (ftsRanks.get(d.file) || 0) : 0;
      const pTf = d.pathTf.get(t.term) || 0;
      const hTf = (d.headerTf.get(t.term) || 0) + (d.symbolTf.get(t.term) || 0);
      const bTf = t.isCjkGram ? 0 : (d.bodyTf.get(t.term) || 0);
      const cjkHdrHit = (t.isCjkGram && d.header.includes(t.term)) ? 1 : 0;
      if (ftsR === 0 && pTf === 0 && hTf === 0 && bTf === 0 && cjkHdrHit === 0) continue;

      let s = ftsR * 1.8;
      if (pTf > 0) s += 2.8 * ((pTf * 2.2) / (pTf + 1.2));
      if (hTf > 0) s += 2.0 * ((hTf * 2.2) / (hTf + 1.2));
      else if (cjkHdrHit > 0) s += 1.6;
      if (bTf > 0) {
        s += (bTf * (k1 + 1)) / (bTf + k1 * (1 - b + b * (d.bodyLen / avgBodyLen)));
      }
      if (s > 0) hits.push({ file: d.file, s });
    }
    if (hits.length === 0) continue;
    const idf = Math.log(1 + (totalFiles - hits.length + 0.5) / (hits.length + 0.5));
    for (const h of hits) {
      rawScore.set(h.file, (rawScore.get(h.file) || 0) + h.s * idf * t.qWeight);
      const list = matchedTerms.get(h.file) || [];
      if (!t.isCjkGram) list.push(t.term);
      matchedTerms.set(h.file, list);
    }
  }

  const bonusScale = Math.max(2.0, Math.log(1 + totalFiles));
  if (signals.explicitPaths.length > 0 || signals.stackFiles.length > 0 || signals.basenames.length > 0) {
    for (const d of docs) {
      const bonus = computeStructuredPathBonus(d.lowerFile, signals, intent, bonusScale);
      if (bonus > 0) {
        rawScore.set(d.file, (rawScore.get(d.file) || 0) + bonus);
        if (!matchedTerms.has(d.file)) matchedTerms.set(d.file, [d.file.split('/').pop()]);
      }
    }
  }

  const rawByFile = new Map();
  const scores = new Map();
  let sum = 0;
  let maxRaw = 0;
  for (const [file, base] of rawScore) {
    const seenFactor = excludeSet && excludeSet.has(file) ? 0.15 : 1.0;
    const adjusted = base * seenFactor;
    if (adjusted <= 0) continue;
    if (adjusted > maxRaw) maxRaw = adjusted;
    rawByFile.set(file, adjusted);
    scores.set(file, adjusted);
    sum += adjusted;
  }
  if (sum <= 0) {
    return { scores: new Map(), rawByFile: new Map(), ranked: [], matchedTerms, signals, maxRaw: 0, termCount: terms.length };
  }
  for (const [file, val] of scores) scores.set(file, val / sum);
  const ranked = [...scores.entries()]
    .map(([file, score]) => ({ file, score, rawScore: rawByFile.get(file) || 0 }))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return { scores, rawByFile, ranked, matchedTerms, signals, maxRaw, termCount: terms.length };
}
