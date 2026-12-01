// 文件骨架视图、双向 2-Hop 符号调用链与末步按行源码直读切片器（零特定宿主耦合，<= 350 行）
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { buildFileSkeleton, estimateTokens, extractLightweightSymbolSpans, queryCbmFileGraph, queryCbmSymbolTrace, queryIndexedFileSymbols } from '../core/index.mjs';
import { sha256 } from '../shared/hash.mjs';
import { compactResponse, packCompactResults } from './cockpit-compact.mjs';
import { createSourceEvidenceId, findIdenticalSource, inspectSourceEvidence } from './cockpit-evidence.mjs';

export function resolveFileContractOwners(idx, relFile) {
  if (typeof idx?.resolveOwners === 'function') return idx.resolveOwners(relFile);
  return [];
}

const CS_GENERIC_BASENAMES = new Set([
  'index.mjs', 'index.js', 'index.ts', 'contract.mjs', 'contract.json',
  'verify.mjs', 'README.md', 'README.en.md', 'SKILL.md', 'AGENTS.md', 'package.json'
]);
const RECOVERY_INDEX_TIMEOUT_MS = 8000;

function csBuildRelocatedBasenameRegex(normPath) {
  const base = normPath.split('/').pop() || '';
  if (!base || !base.includes('.') || CS_GENERIC_BASENAMES.has(base) || base.length < 7) return null;
  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_.-])`);
}

export function matchPathBoundAdrs(adrs, relFile, ownerIds = []) {
  const norm = String(relFile || '').replace(/\\/g, '/');
  const baseRe = norm ? csBuildRelocatedBasenameRegex(norm) : null;
  const direct = [];
  const byContract = [];
  for (const a of adrs || []) {
    const text = a.content || '';
    if (norm && text && (text.includes(norm) || (baseRe && baseRe.test(text)))) {
      direct.push({ ...a, matchKind: '路径直连' });
    } else if (ownerIds.some((cid) => (a.contracts || []).includes(cid))) {
      byContract.push({ ...a, matchKind: '同卡约束' });
    }
  }
  return [...direct, ...byContract];
}

export function formatPathGovernanceLines(idx, relFile) {
  if (typeof idx?.formatGovernanceLines === 'function') {
    return idx.formatGovernanceLines(relFile);
  }
  const dir = relFile.includes('/') ? `${relFile.slice(0, relFile.indexOf('/'))}/` : '根目录';
  return [`模块目录: ${dir}（通用代码仓库模式）`];
}

function parseFileRangeSpec(projectRoot, rawTarget, strict = false) {
  const cleaned = String(rawTarget || '').trim().replace(/^\.\//, '');
  const m = cleaned.match(/^(.+?)(?::|#L?)(\d+)(?:-\s*L?(\d+))?$/);
  const pathPart = m ? m[1] : cleaned;
  const abs = resolve(projectRoot, pathPart);
  const rel = relative(projectRoot, abs).split(sep).join('/');
  if (!rel || isAbsolute(rel) || rel.startsWith('..') || !existsSync(abs)) return null;
  try {
    if (!statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  if (strict && m) {
    const startLine = Number(m[2]);
    const endLine = Number(m[3] || m[2]);
    if (!Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) return null;
    return { abs, rel, startLine, endLine };
  }
  const startLine = m ? Math.max(1, Number(m[2])) : 1;
  const endLine = m ? Math.max(startLine, Number(m[3] || m[2])) : null;
  return { abs, rel, startLine, endLine };
}

function formatNumberedSliceBlock(idx, abs, rel, startLine, endLine, symbolTitle = '') {
  const allLines = readFileSync(abs, 'utf8').split(/\r?\n/);
  const s = Math.max(1, Math.min(startLine, allLines.length));
  const e = endLine ? Math.max(s, Math.min(endLine, allLines.length)) : allLines.length;
  const headTitle = symbolTitle ? `${rel}:L${s}-L${e} (${symbolTitle})` : `${rel}:L${s}-L${e}`;
  const out = [
    `=== [末步源码真源直读] ${headTitle} ===`,
    ...formatPathGovernanceLines(idx, rel),
    `--- 源码行区间 L${s}..L${e}（文件总计 ${allLines.length} 行） ---`
  ];
  for (let ln = s; ln <= e; ln++) out.push(`L${ln}: ${allLines[ln - 1]}`);
  return out.join('\n');
}

export function renderBoundedSourceSlice(idx, rawTarget) {
  const fileSpec = parseFileRangeSpec(idx.root, rawTarget);
  if (fileSpec) {
    return formatNumberedSliceBlock(idx, fileSpec.abs, fileSpec.rel, fileSpec.startLine, fileSpec.endLine);
  }
  const trace = queryCbmSymbolTrace(idx.root, rawTarget);
  const codeDefs = (trace?.definitions || []).filter((d) => d.file && d.startLine > 0);
  if (codeDefs.length === 0) return null;
  return codeDefs.map((d) => {
    const abs = resolve(idx.root, d.file);
    if (!existsSync(abs)) return null;
    return formatNumberedSliceBlock(idx, abs, d.file, d.startLine, Math.max(d.startLine, d.endLine), `${d.label} ${d.name}${d.signature}`);
  }).filter(Boolean).join('\n\n') || null;
}

function resolveCompactFile(root, target) {
  const file = parseFileRangeSpec(root, target, true);
  if (!file) return null;
  try {
    const actual = realpathSync(file.abs);
    const realRoot = realpathSync(root);
    const within = relative(realRoot, actual);
    if (isAbsolute(within) || within === '..' || within.startsWith(`..${sep}`)) return null;
    return { ...file, abs: actual, root: realRoot };
  } catch {
    return null;
  }
}

function sourceCoordinates(range) {
  return { file: range.rel, startLine: range.startLine, endLine: range.endLine };
}

function compactSourceResult(range, lines, digest, evidence) {
  const source = lines.slice(range.startLine - 1, range.endLine).join('\n');
  return {
    ...sourceCoordinates(range),
    sha256: digest,
    ...(evidence ? { evidenceId: createSourceEvidenceId(range, digest, source) } : {}),
    source
  };
}

function hasLiveSymbolSpan({ name, startLine, endLine }, lines) {
  return name && Number.isInteger(startLine) && Number.isInteger(endLine)
    && startLine >= 1 && startLine <= endLine && endLine <= lines.length
    && lines.slice(startLine - 1, Math.min(startLine + 3, endLine)).some((line) => line.includes(name));
}

function readCompactSymbol(range, lines, raw, digest, symbol, evidence) {
  const symbols = queryIndexedFileSymbols(range.root, range.rel, { timeoutMs: RECOVERY_INDEX_TIMEOUT_MS });
  const unresolved = (status) => ({ file: range.rel, symbol, status, fallback: 'workspace_search' });
  if (!symbols) return unresolved('index_unavailable');
  const matches = symbols.filter(({ name }) => name === symbol);
  if (matches.length > 1) return unresolved('ambiguous_symbol');
  if (matches.length === 0) return unresolved('symbol_not_found');
  if (!hasLiveSymbolSpan(matches[0], lines)
      || realpathSync(resolve(range.root, range.rel)) !== range.abs
      || !readFileSync(range.abs).equals(raw)) return unresolved('stale_source');
  const { startLine, endLine } = matches[0];
  return {
    ...compactSourceResult({ ...range, startLine, endLine }, lines, digest, evidence),
    symbol
  };
}

function readCompactSourceRange(root, target, { expectedSha256, evidence, symbol, priorEvidenceId, recoverSymbol, relocateIdentical }) {
  const range = resolveCompactFile(root, target);
  if (!range) return { target, status: 'unavailable' };
  if (symbol && range.endLine !== null) return { target, status: 'file_required' };
  if (!symbol && range.endLine === null) return { target, status: 'range_required' };
  try {
    const raw = readFileSync(range.abs);
    const digest = sha256(raw);
    if (expectedSha256 && digest !== expectedSha256) return { target, status: 'stale_source', sha256: digest };
    const lines = raw.toString('utf8').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    if (symbol) return readCompactSymbol(range, lines, raw, digest, symbol.trim(), evidence);
    const outside = range.endLine > lines.length;
    if (priorEvidenceId) {
      const source = outside ? null : lines.slice(range.startLine - 1, range.endLine).join('\n');
      const prior = inspectSourceEvidence(priorEvidenceId, range, digest, source);
      if (!outside && prior.matches) return { ...sourceCoordinates(range), status: 'unchanged' };
      if (relocateIdentical && prior.slice) {
        const identical = findIdenticalSource(lines, raw.length, range.endLine - range.startLine + 1, prior.slice);
        if (identical) {
          const relocated = { ...range, startLine: identical.startLine, endLine: identical.endLine };
          return {
            ...sourceCoordinates(relocated), status: 'identical_source',
            evidenceId: createSourceEvidenceId(relocated, digest, identical.source)
          };
        }
      }
    }
    if (recoverSymbol) {
      const refreshed = readCompactSymbol(range, lines, raw, digest, recoverSymbol, true);
      if (!refreshed.status) return { ...refreshed, status: 'refreshed' };
    }
    if (outside) return { target, status: 'range_outside_file', lines: lines.length };
    if (priorEvidenceId) return { ...sourceCoordinates(range), status: 'stale_evidence', fallback: 'relocate' };
    return compactSourceResult(range, lines, digest, evidence);
  } catch {
    return { target, status: 'unavailable' };
  }
}

export function renderCompactSource(root, targets, budget, opts) {
  const results = targets.map((target) => readCompactSourceRange(root, target, opts));
  const hasErrors = results.some(({ status }) => status && !['unchanged', 'identical_source', 'refreshed'].includes(status));
  const status = hasErrors ? 'unresolved_targets' : 'ok';
  const packed = packCompactResults(results, budget, { status }, hasErrors ? 1 : 0);
  const [first] = results;
  if (packed.exitCode !== 3 || typeof first?.source !== 'string' || !first.symbol) return packed;
  const { file, startLine, endLine } = first;
  return compactResponse({
    status: 'budget_exceeded', file, startLine, endLine,
    minimumBudget: estimateTokens(JSON.stringify({ status, results, omitted: 0 })),
    fallback: 'read_subrange'
  }, budget, 3);
}

export function renderCompactOutline(root, target, budget, symbol) {
  const file = resolveCompactFile(root, target);
  if (!file || file.endLine !== null) return compactResponse({ status: 'file_required' }, budget, 1);
  const symbols = queryIndexedFileSymbols(root, file.rel);
  if (!symbols) return compactResponse({ status: 'index_unavailable', fallback: 'workspace_search' }, budget, 3);
  let raw;
  try { raw = readFileSync(file.abs); }
  catch { return compactResponse({ status: 'unavailable' }, budget, 1); }
  const lines = raw.toString('utf8').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const wanted = symbol?.trim().toLowerCase();
  const found = symbols.filter((item) =>
    hasLiveSymbolSpan(item, lines) && (!wanted || item.name.toLowerCase().includes(wanted))
  ).map(({ name, label, startLine, endLine }) => ({ name, label, startLine, endLine }));
  if (found.length === 0) return compactResponse({ status: 'no_symbols', file: file.rel, fallback: 'workspace_search' }, budget, 1);
  return packCompactResults(found, budget, { status: 'ok', file: file.rel, sha256: sha256(raw), origin: 'index' });
}

export function renderCompactMultiOutline(root, targets, budget, symbol) {
  const wanted = symbol?.trim().toLowerCase() || '';
  const rows = [];
  let hasErrors = false;
  for (const target of targets) {
    const file = resolveCompactFile(root, target);
    if (!file || file.endLine !== null) {
      hasErrors = true;
      rows.push({ target, status: 'file_required' });
      continue;
    }
    let raw;
    try { raw = readFileSync(file.abs); }
    catch {
      hasErrors = true;
      rows.push({ file: file.rel, status: 'unavailable' });
      continue;
    }
    const lines = raw.toString('utf8').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    const indexed = queryIndexedFileSymbols(root, file.rel);
    let origin = 'index';
    let syms = indexed;
    if (!syms) {
      origin = 'lightweight';
      syms = extractLightweightSymbolSpans(lines).map(({ name, label, startLine, endLine }) => ({
        name, label, startLine, endLine
      }));
    }
    const found = (syms || [])
      .filter((item) => hasLiveSymbolSpan(item, lines) && (!wanted || item.name.toLowerCase().includes(wanted)))
      .map(({ name, label, startLine, endLine }) => ({ name, label, startLine, endLine }));
    rows.push({
      file: file.rel,
      sha256: sha256(raw),
      origin,
      symbols: found
    });
  }
  return packCompactResults(rows, budget, { status: hasErrors ? 'partial' : 'ok', mode: 'multi_outline' }, hasErrors ? 1 : 0);
}

function csAppendSymbolDefinitions(out, idx, definitions, tagOwners) {
  const cli = idx?.cliPrefix || 'zoom-cockpit';
  const seenGovFiles = new Set();
  for (const d of definitions) {
    const loc = d.file ? `${d.file}:L${d.startLine}-L${d.endLine}` : d.name;
    out.push(`  · [${d.label}] ${d.name}${d.signature || ''} @ ${loc}${tagOwners(d.file)}`);
    if (!d.file) continue;
    if (d.startLine > 0) {
      out.push(`    末步直读源码: ${cli} zoom ${d.file}:${d.startLine}-${Math.max(d.startLine, d.endLine)} --source`);
    }
    if (seenGovFiles.has(d.file)) continue;
    seenGovFiles.add(d.file);
    for (const gl of formatPathGovernanceLines(idx, d.file)) out.push(`    ${gl}`);
  }
}

function csAppendHopList(out, title, arrow, list, tagOwners) {
  if (list.length === 0) return;
  out.push(`${title} (1~2 Hop, 共 ${list.length} 处):`);
  for (const c of list) out.push(`  · [${c.hop}-Hop ${arrow}] ${c.trust === 'inferred' ? '≈' : ''}${c.name} @ ${c.file}:L${c.startLine}-L${c.endLine}${tagOwners(c.file)}`);
}

function csComputeCompressionPct(rawTokens, skelTokens) {
  return rawTokens > 0 ? Math.round((1 - skelTokens / rawTokens) * 100) : 0;
}

function csBuildFileSkeletonBlock(idx, fileInfo, highlightLines, headerTitle, notes) {
  const cli = idx?.cliPrefix || 'zoom-cockpit';
  const skel = buildFileSkeleton(idx.root, fileInfo.file, { highlightLines });
  const title = headerTitle || fileInfo.file;
  const header = `=== [Zoom-2 文件骨架视图] ${title} (共 ${fileInfo.totalLines} 行) ===`;
  const gov = formatPathGovernanceLines(idx, fileInfo.file);
  const srcHint = `末步直读源码: ${cli} zoom ${fileInfo.file}:1-${fileInfo.totalLines} --source`;
  if (!skel) {
    return {
      text: [header, ...gov, ...(notes || []), '--- 骨架摘要 ---', '（当前未检测到 CBM 图谱，无法提取符号骨架）', srcHint].join('\n'),
      rawTokens: 0,
      skeletonTokens: 0,
      hasSkeleton: false
    };
  }
  const lines = [header, ...gov, ...(notes || []), '--- 骨架摘要 ---', skel.text, srcHint];
  return { text: lines.join('\n'), rawTokens: skel.rawTokens, skeletonTokens: skel.skeletonTokens, hasSkeleton: true };
}

export function renderFileSkeletonZoom(idx, fileInfo, _hasContracts, highlightLines = null, headerTitle = null, notes = []) {
  const block = csBuildFileSkeletonBlock(idx, fileInfo, highlightLines, headerTitle, notes);
  if (!block.hasSkeleton) return block.text;
  const pct = csComputeCompressionPct(block.rawTokens, block.skeletonTokens);
  return `${block.text}\n骨架约 ${block.skeletonTokens} tok / 原文约 ${block.rawTokens} tok（压缩 ${pct}%）`;
}

function csFindEnclosingTopSymbol(symbols, defItem) {
  const containers = (symbols || []).filter((s) => (
    !s.nested && (s.label === 'Function' || s.label === 'Method' || s.label === 'Class')
    && s.startLine > 0 && s.endLine >= defItem.endLine
    && (s.startLine < defItem.startLine || (s.startLine === defItem.startLine && defItem.endLine < s.endLine))
  ));
  return containers.sort((a, b) => a.startLine - b.startLine)[0] || null;
}

function csBuildOneSymbolFileBlock(idx, file, defs) {
  const abs = resolve(idx.root, file);
  if (!existsSync(abs)) return null;
  const totalLines = readFileSync(abs, 'utf8').split(/\r?\n/).length;
  const syms = queryCbmFileGraph(idx.root, file)?.symbols || [];
  const highlightLines = new Set();
  const notes = [];
  for (const d of defs) {
    if (d.startLine <= 0) continue;
    const enc = csFindEnclosingTopSymbol(syms, d);
    highlightLines.add(enc ? enc.startLine : d.startLine);
    if (enc) notes.push(`↳ 命中嵌套符号 ${d.name} @ L${d.startLine}-L${d.endLine}`);
  }
  return csBuildFileSkeletonBlock(idx, { file, totalLines }, highlightLines, null, notes);
}

function csRenderSymbolSkeletonZoom(idx, trace) {
  const byFile = new Map();
  for (const d of trace.definitions || []) {
    if (!d.file) continue;
    if (!byFile.has(d.file)) byFile.set(d.file, []);
    byFile.get(d.file).push(d);
  }
  if (byFile.size === 0) return null;
  const blocks = [...byFile.entries()].slice(0, 3)
    .map(([file, defs]) => csBuildOneSymbolFileBlock(idx, file, defs))
    .filter(Boolean);
  if (blocks.length === 0) return null;
  const out = [];
  if (trace.matchTier && trace.matchTier !== 'exact') out.push('（未精确命中符号名，以下为模糊候选）');
  out.push(blocks.map((b) => b.text).join('\n\n'));
  if (byFile.size > 3) out.push(`（另有 ${byFile.size - 3} 个候选文件未展开）`);
  const totalRaw = blocks.reduce((s, b) => s + b.rawTokens, 0);
  const totalSkel = blocks.reduce((s, b) => s + b.skeletonTokens, 0);
  if (blocks.some((b) => b.hasSkeleton)) {
    out.push(`骨架约 ${totalSkel} tok / 原文约 ${totalRaw} tok（压缩 ${csComputeCompressionPct(totalRaw, totalSkel)}%）`);
  }
  return out.join('\n');
}

export function renderCbmSymbolZoom(idx, rawTarget, _hasContracts, opts = {}) {
  const trace = queryCbmSymbolTrace(idx.root, rawTarget);
  if (!trace) return null;
  if (opts?.skeleton) {
    const skelOut = csRenderSymbolSkeletonZoom(idx, trace);
    if (skelOut !== null) return skelOut;
  }
  const tagOwners = (rel) => {
    const ow = rel ? resolveFileContractOwners(idx, rel) : [];
    return ow.length > 0 ? ` [契约:${ow.join(',')}]` : '';
  };
  const out = [`=== [CBM 开源图谱符号定位与双向 2-Hop 调用链] "${rawTarget}" ===`];
  if (trace.matchTier && trace.matchTier !== 'exact') out.push('（未精确命中符号名，以下为模糊候选）');
  out.push(`定义位置 (共 ${trace.definitions.length} 处):`);
  csAppendSymbolDefinitions(out, idx, trace.definitions, tagOwners);
  csAppendHopList(out, '上游调用方 Callers', '←', trace.callers, tagOwners);
  csAppendHopList(out, '下游被调方 Callees', '→', trace.callees, tagOwners);
  return out.join('\n');
}
