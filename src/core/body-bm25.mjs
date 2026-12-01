// Dual-grain identifier tokenizer + multi-language query signal extraction + C-native SQLite FTS5 BM25 wrapper (zero external deps, zero magic weights)
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import {
  extractExplicitPathsAndBasenames,
  parseMultiLangStackFrames,
  rankStructuredPathChannel
} from './stacktrace-signals.mjs';
import { extractRm3FeedbackTerms, querySqliteFtsChunks } from './sqlite-fts-engine.mjs';
import { expandCjkSoftwareTerms } from './cjk-code-lexicon.mjs';

const BODY_CACHE = new Map();
const BODY_CACHE_MAX = 4096;
const MAX_BODY_BYTES = 65536;
const MAX_QUERY_TERMS = 512;
const CORMACK_RRF_K = 60;
const SEEN_EPSILON = 1e-9;

// GitHub / GitLab Issue template boilerplate lines & telemetry blocks that previously poisoned VSCode `issueReporterMain.ts`
const ISSUE_BOILERPLATE_LINE_RE = /^\s*(?:[-*#>\s]*)(?:vs\s*code\s*version|os\s*version|steps\s+to\s+reproduce|does\s+this\s+issue\s+occur\s+when\s+all\s+extensions\s+are\s+disabled|launch\s+with\s+`?code\s+--disable-extensions`?|--disable-extensions|reproduces\s+without\s+extensions|system\s+info(?:rmation)?|extensions\s*\(\d+\)|a\/b\s+experiments|additional\s+context|environment\s+info(?:rmation)?|your\s+environment|bug\s+description|describe\s+the\s+bug|expected\s+behaviou?r|actual\s+behaviou?r|screenshots?|version\s+of\s+[a-z0-9_.-]+)\b.*$/i;
const TELEMETRY_SECTION_HEADER_RE = /^\s*(?:#+\s*|\*\*\s*)?(?:vs\s*code\s*version|os\s*version|system\s+info(?:rmation)?|a\/b\s+experiments|extensions\s*\(\d+\)|process\s+info)\s*(?:\*\*)?:?\s*$/i;
const NON_TELEMETRY_HEADING_RE = /^\s*(?:#{1,6}\s+\S|\*\*[A-Za-z][^*\n]{2,60}\*\*:?\s*$)/;
const TELEMETRY_LINE_RE = /^\s*(?:[a-z0-9_-]{4,24}:\d{6,14}|(?:cpu|gpu\s+status|memory\s*\(system\)|load\s*\(avg\)|vm|process\s+argv|screen\s+reader|remote)\s*:.+|(?:windows_nt|darwin|linux)\s+(?:x64|x86|arm64|aarch64)\b.*|\d+\.\d+\.\d+(?:-[a-z0-9.]+)?(?:\s*\([^)]+\))?)\s*$/i;
const STACK_OR_ERROR_LINE_RE = /^\s*(?:at\s+\S+|File\s+"[^"]+",\s+line\s+\d+|Traceback\s+\(most recent call last\):|[A-Z][A-Za-z0-9_.]*(?:Error|Exception|Panic):)/;
const AUX_NON_CORE_PATH_RE = /(?:^|\/)(?:docs?|documentation|examples?|samples?|sandbox|galleries|benchmarks?|demos?|testdata|third_party|externals?|attic|website|site|fixtures|migrations\/0\d{3}_[^/]*)(?:\/|$)|\.min\.[cm]?js$/i;
const CONFIG_OR_DOC_FILE_RE = /(?:^|\/)(?:Dockerfile(?:\.[A-Za-z0-9_.-]+)?|Makefile|CMakeLists\.txt)$|\.(?:toml|ya?ml|json|xml|gradle|properties|ini|cfg|conf|md|rst|html?)$/i;
const CONFIG_OR_DOC_INTENT_RE = /\b(?:pyproject|cargo\.toml|go\.mod|pom\.xml|pom|maven|gradle|cmake|makefile|dockerfile|package\.json|tsconfig|requirements\.txt|dependenc(?:y|ies)|semver|bom|manifest|workflow|github\s+actions|i18n|locale|translations?|readme|documentation|yaml|yml|toml|properties|html|template)\b|依赖版本|构建配置|国际化|多语言|文档/i;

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

const CODE_EXT_SET = new Set([
  'py', 'pyi', 'pyx', 'pxd', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'mts', 'cts',
  'svelte', 'vue', 'astro', 'go', 'rs', 'java', 'kt', 'kts', 'rb', 'rbw', 'php', 'cs',
  'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'swift', 'scala', 'proto', 'graphql', 'gql', 'sql', 'sh', 'bash', 'cmake'
]);

/**
 * BLIZZARD (Rahman & Roy, FSE 2018) Issue Query Purifier:
 * Strips GitHub Issue environment/diagnostic template headers, VSCode telemetry sections, and raw HTTP URLs
 * while preserving fenced code blocks, stack traces, inline backtick entities, and bilingual descriptions.
 */
export function purifyIssueQuery(rawQuery) {
  const raw = String(rawQuery || '');
  if (!raw) return '';
  const lines = raw.split(/\r?\n/);
  const kept = [];
  let inFence = false;
  let skipDetailsBlock = false;
  let inTelemetrySection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      inTelemetrySection = false;
      kept.push(line);
      continue;
    }
    if (inFence) {
      kept.push(line);
      continue;
    }
    if (/^\s*<details>\s*$/i.test(trimmed) && /system\s+info|extensions|experiments/i.test(lines[i + 1] || '')) {
      skipDetailsBlock = true;
      continue;
    }
    if (skipDetailsBlock) {
      if (/^\s*<\/details>\s*$/i.test(trimmed)) skipDetailsBlock = false;
      continue;
    }
    if (TELEMETRY_SECTION_HEADER_RE.test(trimmed)) {
      inTelemetrySection = true;
      continue;
    }
    if (inTelemetrySection) {
      if (NON_TELEMETRY_HEADING_RE.test(trimmed) || STACK_OR_ERROR_LINE_RE.test(line)) {
        inTelemetrySection = false;
      } else {
        continue;
      }
    }
    if (ISSUE_BOILERPLATE_LINE_RE.test(trimmed) || TELEMETRY_LINE_RE.test(trimmed)) continue;
    // Strip markdown separator rows and raw HTTP URLs that inject repo/org tokens
    if (/^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed)) continue;
    const urlCleaned = line.replace(/https?:\/\/[^\s)>\]"']+/gi, ' ');
    kept.push(urlCleaned);
  }
  const joined = kept.join('\n').trim();
  return joined || raw;
}

export function isConfigOrDocCandidateFile(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return Boolean(norm && CONFIG_OR_DOC_FILE_RE.test(norm));
}

export function hasConfigOrDocIntent(rawQuery, signals = null) {
  if (signals?.hasConfigIntent !== undefined) return Boolean(signals.hasConfigIntent);
  const q = String(rawQuery || '');
  if (CONFIG_OR_DOC_INTENT_RE.test(q)) return true;
  for (const p of [...(signals?.explicitPaths || []), ...(signals?.basenames || [])]) {
    if (CONFIG_OR_DOC_FILE_RE.test(p)) return true;
  }
  return false;
}

export function isSecondaryNonCoreFile(relPath, signals = null, { includeAux = false } = {}) {
  if (includeAux) return false;
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const isAuxDir = AUX_NON_CORE_PATH_RE.test(norm);
  const isCfgOrDoc = isConfigOrDocCandidateFile(norm);
  if (!isAuxDir && !isCfgOrDoc) return false;

  const low = norm.toLowerCase();
  const base = low.includes('/') ? low.slice(low.lastIndexOf('/') + 1) : low;
  if (signals) {
    for (const p of signals.explicitPaths || []) {
      if (low === p || low.endsWith(`/${p}`)) return false;
    }
    for (const p of signals.stackFiles || []) {
      if (low === p || low.endsWith(`/${p}`)) return false;
    }
    for (const b of signals.basenames || []) {
      if (base === b && !isAuxDir) return false;
    }
    if (isCfgOrDoc && !isAuxDir && signals.hasConfigIntent) {
      return false;
    }
  }
  return true;
}

const DEF_SYMBOL_RE = /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:async\s+)?(?:def|class|function|func|fn|struct|interface|type|enum|trait|protocol|module|const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;

function splitSubwords(raw) {
  const cleaned = raw.replace(/^_+|_+$/g, '');
  if (!cleaned) return [];
  const expanded = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return expanded.split(/[^A-Za-z0-9]+/).filter(Boolean).map((p) => p.toLowerCase());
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
  for (const m of text.matchAll(/[A-Za-z0-9_]+|[\u4e00-\u9fff]+/g)) {
    const raw = m[0];
    if (raw.charCodeAt(0) > 127) {
      out.push(keepMeta ? { term: raw, isCompound: false, isCjk: true, isCjkGram: false } : raw);
      if (includeCjkGrams && raw.length >= 4) {
        for (let i = 0; i <= raw.length - 2; i++) {
          const gram = raw.slice(i, i + 2);
          out.push(keepMeta ? { term: gram, isCompound: false, isCjk: true, isCjkGram: true } : gram);
        }
      }
      continue;
    }
    if (/^\d+$/.test(raw)) {
      if (raw.length >= 3 && raw.length <= 6) {
        out.push(keepMeta ? { term: raw, isCompound: false, isCjk: false, isCjkGram: false } : raw);
      }
      continue;
    }
    const low = raw.toLowerCase();
    const compound = isCompoundIdentifier(raw);
    if (low.length >= 2 && !BODY_STOP_WORDS.has(low)) {
      out.push(keepMeta ? { term: low, isCompound: compound, isCjk: false, isCjkGram: false } : low);
    }
    if (compound) {
      for (const sub of splitSubwords(raw)) {
        if (sub.length >= 2 && sub !== low && !/^\d+$/.test(sub) && !BODY_STOP_WORDS.has(sub)) {
          out.push(keepMeta ? { term: sub, isCompound: false, isCjk: false, isCjkGram: false } : sub);
        }
      }
    }
  }
  return out;
}

export function extractQuerySignals(query) {
  const raw = purifyIssueQuery(query);
  const stackFrames = parseMultiLangStackFrames(raw);
  const { explicitPaths, basenames } = extractExplicitPathsAndBasenames(raw);

  const stackFiles = [];
  const seenStackFile = new Set();
  const stackSymbols = new Set();
  for (const f of stackFrames) {
    if (!seenStackFile.has(f.lowerFile)) {
      seenStackFile.add(f.lowerFile);
      stackFiles.push(f.lowerFile);
    }
    if (f.methodName && f.methodName.length >= 2) {
      stackSymbols.add(f.methodName.toLowerCase());
    }
  }

  const entityWhole = new Set(stackSymbols);
  const entitySub = new Set();
  const headlineTerms = new Set();

  const recordEntity = (ident) => {
    const low = ident.toLowerCase();
    if (low.length >= 2 && !BODY_STOP_WORDS.has(low)) entityWhole.add(low);
    if (isCompoundIdentifier(ident)) {
      for (const sub of splitSubwords(ident)) {
        if (sub.length >= 2 && sub !== low && !BODY_STOP_WORDS.has(sub)) entitySub.add(sub);
      }
    }
  };

  // Preserve issue title / first 3 non-empty summary lines so pasted external logs never crowd out core intent terms
  const nonEmptyLines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('```'));
  for (const line of nonEmptyLines.slice(0, 3)) {
    for (const tok of tokenizeDualText(line, { includeCjkGrams: false })) {
      if (tok.length >= 2) headlineTerms.add(tok);
    }
  }

  for (const m of raw.matchAll(/`([^`\n]{2,140})`/g)) {
    for (const id of m[1].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
      const low = id[0].toLowerCase();
      if (id[0].length >= 3 && !CODE_EXT_SET.has(low)) {
        recordEntity(id[0]);
        if (!BODY_STOP_WORDS.has(low)) headlineTerms.add(low);
      }
    }
  }
  // CLI long options (e.g. `--recursive=y`, `--ignore-paths`) map directly to config/CLI option identifiers
  for (const m of raw.matchAll(/(?:^|[\s"'`(])--([A-Za-z][A-Za-z0-9_-]{2,48})/g)) {
    for (const part of m[1].split(/[-_]+/)) {
      if (part.length >= 3 && !BODY_STOP_WORDS.has(part.toLowerCase())) {
        recordEntity(part);
        headlineTerms.add(part.toLowerCase());
      }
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

  const isPythonTraceback = /Traceback \(most recent call last\):/i.test(raw);
  const hasStackTrace = isPythonTraceback
    || stackFrames.some((f) => f.lang !== 'diagnostic')
    || stackFiles.length >= 2;
  const hasCjk = /[\u4e00-\u9fff]/.test(raw);
  const hasConfigIntent = hasConfigOrDocIntent(raw, { explicitPaths, basenames });
  // BLIZZARD query regime: ST (Stack Trace), PE (Program Entities), NL (Natural Language / Cross-Lingual)
  const regime = hasStackTrace ? 'ST' : (entityWhole.size > 0 ? 'PE' : 'NL');

  return {
    purifiedQuery: raw,
    regime,
    hasCjk,
    hasConfigIntent,
    headlineTerms,
    explicitPaths,
    stackFiles,
    stackFrames,
    stackSymbols: [...stackSymbols],
    stackInnermostLast: isPythonTraceback,
    basenames,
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

function collectDistinctQueryTerms(query, signals = null) {
  const headlineSet = signals?.headlineTerms || null;
  const tokens = tokenizeDualText(query, { includeCjkGrams: true, keepMeta: true });
  const map = new Map();
  for (const item of tokens) {
    const prev = map.get(item.term);
    const isHeadline = Boolean(headlineSet?.has(item.term));
    if (!prev) {
      map.set(item.term, {
        term: item.term,
        isCompound: item.isCompound,
        isCjk: Boolean(item.isCjk),
        isCjkGram: item.isCjkGram,
        isHeadline,
        isLexiconBridge: false,
        count: 1
      });
    } else {
      prev.count++;
      if (item.isCompound) prev.isCompound = true;
      if (isHeadline) prev.isHeadline = true;
      if (!item.isCjkGram) prev.isCjkGram = false;
    }
  }
  if (signals?.hasCjk || /[\u4e00-\u9fff]/.test(query)) {
    for (const eng of expandCjkSoftwareTerms(query)) {
      if (!map.has(eng) && !BODY_STOP_WORDS.has(eng)) {
        map.set(eng, {
          term: eng,
          isCompound: false,
          isCjk: false,
          isCjkGram: false,
          isHeadline: false,
          isLexiconBridge: true,
          count: 1
        });
      }
    }
  }
  // Preserve headline/backticked terms first so large pasted external logs cannot evict core issue keywords
  const list = [...map.values()].sort((a, b) => (
    Number(a.isCjkGram) - Number(b.isCjkGram)
    || Number(a.isLexiconBridge) - Number(b.isLexiconBridge)
    || Number(b.isHeadline) - Number(a.isHeadline)
    || Number(b.isCompound) - Number(a.isCompound)
    || b.count - a.count
    || a.term.localeCompare(b.term)
  ));
  return list.slice(0, MAX_QUERY_TERMS);
}

export function scoreBodyBm25(projectRoot, query, files, opts = {}) {
  const signals = opts.signals || extractQuerySignals(query);
  const purified = signals.purifiedQuery || purifyIssueQuery(query);
  const terms = collectDistinctQueryTerms(purified, signals);
  const totalFiles = files.length;
  if (totalFiles === 0 || (terms.length === 0 && signals.explicitPaths.length === 0 && signals.stackFiles.length === 0 && signals.basenames.length === 0)) {
    return {
      scores: new Map(),
      rawByFile: new Map(),
      ranked: [],
      matchedTerms: new Map(),
      functionsByFile: new Map(),
      idfByTerm: new Map(),
      structuredRanked: [],
      signals,
      maxRaw: 0,
      termCount: terms.length
    };
  }

  const excludeSet = opts.excludeFiles
    ? new Set([...opts.excludeFiles].map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))
    : null;
  const intent = opts.intent || 'explore';

  // 1. Native SQLite C-engine BLUiR 4-Field BM25+ & SDM NEAR() over AST symbol chunks + file chunks
  let ftsRes = querySqliteFtsChunks(projectRoot, terms, files, tokenizeDualText, {
    fileHeaders: opts.fileHeaders,
    handle: opts.handle || null,
    protectedTerms: signals.entityWhole
  });

  // 1B. Lavrenko-Croft RM3 KL-Divergence Pseudo-Relevance Feedback on NL / indirect queries
  if (
    projectRoot
    && !opts.fileHeaders
    && opts.enableRm3 !== false
    && signals.regime !== 'ST'
    && files.length >= 12
    && ftsRes.rawByFile.size > 0
  ) {
    const initCoreOrder = [...ftsRes.rawByFile.entries()]
      .filter(([f]) => !isSecondaryNonCoreFile(f, signals, opts))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([f]) => f);
    if (initCoreOrder.length > 0) {
      const rm3Terms = extractRm3FeedbackTerms(projectRoot, terms, initCoreOrder, { maxFeedbackTerms: 6 });
      if (rm3Terms.length > 0) {
        const expandedRes = querySqliteFtsChunks(projectRoot, [...terms, ...rm3Terms], files, tokenizeDualText, {
          handle: opts.handle || null,
          protectedTerms: signals.entityWhole
        });
        if (expandedRes.rawByFile.size > 0) {
          // Lavrenko-Croft linear interpolation (lambda = 0.70 original query, 0.30 RM3 expansion) preserves continuous BM25 ratios
          let maxInit = 0;
          let maxExp = 0;
          for (const v of ftsRes.rawByFile.values()) if (v > maxInit) maxInit = v;
          for (const v of expandedRes.rawByFile.values()) if (v > maxExp) maxExp = v;
          const expScale = maxInit > 0 && maxExp > 0 ? (maxInit / maxExp) : 1;
          const mergedRaw = new Map();
          for (const f of new Set([...ftsRes.rawByFile.keys(), ...expandedRes.rawByFile.keys()])) {
            const sInit = ftsRes.rawByFile.get(f) || 0;
            const sExp = (expandedRes.rawByFile.get(f) || 0) * expScale;
            mergedRaw.set(f, 0.70 * sInit + 0.30 * sExp);
          }
          const mergedFuncs = new Map(expandedRes.functionsByFile);
          for (const [f, syms] of ftsRes.functionsByFile.entries()) {
            if (!mergedFuncs.has(f)) mergedFuncs.set(f, syms);
          }
          const mergedMatched = new Map(expandedRes.matchedTerms);
          for (const [f, mList] of ftsRes.matchedTerms.entries()) {
            if (mList.length > 0) mergedMatched.set(f, mList);
          }
          ftsRes = {
            rawByFile: mergedRaw,
            functionsByFile: mergedFuncs,
            matchedTerms: mergedMatched,
            idfByTerm: expandedRes.idfByTerm
          };
        }
      }
    }
  }

  const rawScore = new Map(ftsRes.rawByFile);
  const matchedTerms = new Map(ftsRes.matchedTerms);

  // 2. External nodes_fts reciprocal-rank channel (supports synthetic in-memory DBs with empty fileHeaders)
  if (opts.ftsByTerm && opts.ftsByTerm.size > 0) {
    for (const [term, rankMap] of opts.ftsByTerm.entries()) {
      for (const [file, rr] of rankMap.entries()) {
        rawScore.set(file, (rawScore.get(file) || 0) + rr);
        const list = matchedTerms.get(file) || [];
        if (!list.includes(term)) list.push(term);
        matchedTerms.set(file, list);
      }
    }
  }

  // 3. Structured path / stacktrace channel fused via unweighted Cormack RRF(k=60)
  const structuredRanked = rankStructuredPathChannel(files, signals, { intent });
  if (structuredRanked.length > 0) {
    if (rawScore.size === 0) {
      for (const item of structuredRanked) {
        rawScore.set(item.file, 1 / (CORMACK_RRF_K + item.rank));
        matchedTerms.set(item.file, [item.file.split('/').pop()]);
      }
    } else {
      const ftsOrder = [...rawScore.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const ftsRankMap = new Map(ftsOrder.map(([f], i) => [f, i + 1]));
      const structRankMap = new Map(structuredRanked.map((s) => [s.file, s.rank]));
      const allMatched = new Set([...ftsRankMap.keys(), ...structRankMap.keys()]);
      for (const f of allMatched) {
        let rrf = 0;
        const rFts = ftsRankMap.get(f);
        const rStr = structRankMap.get(f);
        if (rFts) rrf += 1 / (CORMACK_RRF_K + rFts);
        if (rStr) rrf += 1 / (CORMACK_RRF_K + rStr);
        rawScore.set(f, rrf);
        if (!matchedTerms.has(f)) matchedTerms.set(f, [f.split('/').pop()]);
      }
    }
  }

  if (rawScore.size === 0) {
    return {
      scores: new Map(),
      rawByFile: new Map(),
      ranked: [],
      matchedTerms,
      functionsByFile: ftsRes.functionsByFile,
      idfByTerm: ftsRes.idfByTerm,
      structuredRanked,
      signals,
      maxRaw: 0,
      termCount: terms.length
    };
  }

  // 4. Deterministic 3-Tier Set-Complement Partitioning:
  //    Tier A: Unseen Core Source Files -> Tier B: Unseen Secondary Aux Files (docs/examples/testdata) -> Tier C: Seen Files
  const unseenCore = [];
  const unseenAux = [];
  const seenEntries = [];
  for (const [file, val] of rawScore.entries()) {
    if (!(val > 0)) continue;
    if (excludeSet && excludeSet.has(file)) {
      seenEntries.push([file, val]);
    } else if (isSecondaryNonCoreFile(file, signals, opts)) {
      unseenAux.push([file, val]);
    } else {
      unseenCore.push([file, val]);
    }
  }
  unseenCore.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  unseenAux.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  seenEntries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  // Place secondary aux files strictly behind unseen core files so docs/examples never steal core Top-10 slots
  let unseenEntries = unseenCore;
  if (unseenCore.length > 0 && unseenAux.length > 0) {
    const minCore = unseenCore[unseenCore.length - 1][1];
    const maxAux = unseenAux[0][1] || 1;
    const auxScale = maxAux >= minCore ? (minCore / (maxAux * 4)) : 0.25;
    unseenEntries = [
      ...unseenCore,
      ...unseenAux.map(([f, v]) => [f, v * auxScale])
    ];
  } else if (unseenCore.length === 0) {
    unseenEntries = unseenAux;
  }

  const rawByFile = new Map();
  const scores = new Map();
  let maxRaw = 0;

  if (unseenEntries.length > 0) {
    let unseenSum = 0;
    for (const [, val] of unseenEntries) {
      unseenSum += val;
      if (val > maxRaw) maxRaw = val;
    }
    for (const [file, val] of unseenEntries) {
      rawByFile.set(file, val);
      scores.set(file, val / unseenSum);
    }
    for (let i = 0; i < seenEntries.length; i++) {
      const [file, val] = seenEntries[i];
      const eps = SEEN_EPSILON / (1 + i);
      rawByFile.set(file, eps);
      scores.set(file, eps);
      if (val > maxRaw) maxRaw = val;
    }
  } else {
    let seenSum = 0;
    for (const [, val] of seenEntries) {
      seenSum += val;
      if (val > maxRaw) maxRaw = val;
    }
    for (const [file, val] of seenEntries) {
      rawByFile.set(file, val);
      scores.set(file, val / seenSum);
    }
  }

  const ranked = [
    ...unseenEntries.map(([file, raw]) => ({ file, score: scores.get(file) || 0, rawScore: raw, seen: false })),
    ...seenEntries.map(([file]) => ({ file, score: scores.get(file) || 0, rawScore: rawByFile.get(file) || 0, seen: true }))
  ];

  return {
    scores,
    rawByFile,
    ranked,
    matchedTerms,
    functionsByFile: ftsRes.functionsByFile,
    idfByTerm: ftsRes.idfByTerm,
    structuredRanked,
    signals,
    maxRaw,
    termCount: terms.length
  };
}
