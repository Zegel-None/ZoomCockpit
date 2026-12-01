// 主控三级按需变焦命令调度器（通用图谱/源码下钻 + 可插拔宿主适配层，<= 350 行）
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { cmdImpact, detectGitDirtyFiles, getCbmGraphSummary, queryCbmFileGraph } from '../core/index.mjs';
import { finalizeCliTextView, finalizeZoomCliResult, parseBudgetOption } from './cockpit-budget.mjs';
import { SOURCE_EVIDENCE_ID } from './cockpit-evidence.mjs';
import { buildCockpitGraphIndex, extractFullHeaderComment, resolveCockpitAdapter } from './cockpit-index.mjs';
import { renderFocusBrief } from './cockpit-focus.mjs';
import { renderBuiltinZoomTopic, renderDecisionsZoom, renderDomainOrContract, renderSingleFileZoom } from './cockpit-render.mjs';
import { formatPathGovernanceLines, renderBoundedSourceSlice, renderCbmSymbolZoom, renderCompactMultiOutline, renderCompactOutline, renderCompactSource, renderFileSkeletonZoom } from './cockpit-source.mjs';

const BUILTIN_TOPICS = new Set(['rules', 'tests', 'gaps', 'all']);

function ckcComputeContractLayers(nodes) {
  const byId = new Map((nodes || []).map((n) => [n.id, n]));
  const memo = new Map();
  const visiting = new Set();
  const depthOf = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const deps = (byId.get(id)?.dependsOnIds || []).filter((d) => byId.has(d));
    const depth = deps.length === 0 ? 0 : 1 + Math.max(...deps.map(depthOf));
    visiting.delete(id);
    memo.set(id, depth);
    return depth;
  };
  for (const n of nodes || []) depthOf(n.id);
  return memo;
}

export function cmdBrief(projectRoot, opts = {}) {
  const budgetOpt = parseBudgetOption(opts.budget);
  if (!budgetOpt.ok) return { exitCode: 3, stderr: budgetOpt.stderr };
  const adapter = resolveCockpitAdapter(opts.adapter);
  const idx = buildCockpitGraphIndex(projectRoot, { adapter });
  const cbm = getCbmGraphSummary(idx.root);
  if (typeof opts.focus === 'string' && opts.focus.trim()) {
    const focused = renderFocusBrief(idx, cbm, opts, budgetOpt.value);
    if (focused.exitCode === 0 && typeof opts.out === 'string' && opts.out.trim()) {
      const absOut = resolve(projectRoot, opts.out.trim());
      mkdirSync(dirname(absOut), { recursive: true });
      writeFileSync(absOut, `${focused.stdout}\n`, 'utf8');
    }
    return focused;
  }
  const dirtyFiles = detectGitDirtyFiles(idx.root);
  if (opts.json) {
    const payload = {
      head: idx.gitHead,
      project: idx.atlas.project.name,
      moduleCount: idx.atlas.project.moduleCount,
      domains: idx.domains.length,
      languages: idx.liveMeta.languages,
      tests: idx.liveMeta.testSummaries.length,
      ...(dirtyFiles.length > 0 ? { dirtyFiles } : {}),
      cbmGraph: cbm
    };
    return { exitCode: 0, stdout: JSON.stringify(payload, null, 2), summary: payload };
  }
  const layerMap = (idx.graph.nodes || []).length > 0 ? ckcComputeContractLayers(idx.graph.nodes) : new Map();
  const baseMd = adapter.renderBriefMarkdown(idx, cbm, layerMap).trimEnd();
  const dirtyBanner = dirtyFiles.length > 0
    ? `> [Active Working Set] 检测到 ${dirtyFiles.length} 个未提交变更：${dirtyFiles.slice(0, 6).map((f) => `\`${f}\``).join(', ')}${dirtyFiles.length > 6 ? ' ...' : ''} | 续接焦点：\`${adapter.cliPrefix} brief --focus auto\` | 改后审计：\`${adapter.cliPrefix} impact --diff\`\n\n`
    : '';
  const view = finalizeCliTextView(`${dirtyBanner}${baseMd}`, budgetOpt.value, `${adapter.cliPrefix} brief`);
  if (!view.ok) return { exitCode: view.exitCode, stderr: view.stderr };
  if (typeof opts.out === 'string' && opts.out.trim()) {
    const absOut = resolve(projectRoot, opts.out.trim());
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, `${view.stdout}\n`, 'utf8');
  }
  return { exitCode: 0, stdout: view.stdout };
}

function ckcLookupFileInfo(idx, target) {
  let rel = idx.fileHeaders[target] !== undefined
    ? target
    : Object.keys(idx.fileHeaders).find((f) => f.endsWith('/' + target));
  if (!rel) {
    const candAbs = resolve(idx.root, target);
    const r = relative(idx.root, candAbs).split(sep).join('/');
    if (!r || isAbsolute(r) || r.startsWith('..') || !existsSync(candAbs)) return null;
    try { if (!statSync(candAbs).isFile()) return null; } catch { return null; }
    rel = r;
  }
  const abs = resolve(idx.root, rel);
  if (!existsSync(abs)) return null;
  const raw = readFileSync(abs, 'utf8');
  const owners = typeof idx.resolveOwners === 'function' ? idx.resolveOwners(rel) : [];
  return {
    file: rel,
    owners,
    isSharedGov: false,
    header: idx.fileHeaders[rel] || extractFullHeaderComment(raw) || '源码模块',
    totalLines: raw.split(/\r?\n/).length
  };
}

function ckcLooksLikeExplicitFilePath(target) {
  if (target.includes('/api/')) return false;
  return target.includes('/') || /\.(?:mjs|cjs|js|ts|tsx|jsx|mts|cts|py|go|rs|java|kt|rb|php|c|cpp|h|cs|swift|toml|json|jsonl|cmd|sh|md|yml|yaml)$/i.test(target);
}

function ckcIsStandaloneZoomTarget(idx, tok) {
  if (!tok) return false;
  const c = tok.replace(/^\.\//, '');
  if (BUILTIN_TOPICS.has(c)) return true;
  if (idx.domains.some((d) => d.step === c || d.id === c)) return true;
  if ((idx.graph.nodes || []).some((n) => n.id === c)) return true;
  return Boolean(ckcLookupFileInfo(idx, c));
}

function ckcResolveAllTarget(idx, adapter, stubsFlag, hasContracts) {
  if (stubsFlag && adapter.id !== 'generic') {
    const stubOut = (idx.graph.nodes || []).map((c) => renderDomainOrContract(null, c, true, hasContracts)).join('\n\n');
    if (stubOut) return stubOut;
  }
  const isGen = adapter.id === 'generic';
  return idx.domains.map((d) => renderDomainOrContract(d, null, false, hasContracts, true, isGen)).join('\n\n');
}

function ckcTryTopicOrFileZoom(idx, adapter, target, arg1, hasContracts, opts = {}) {
  const builtinOut = renderBuiltinZoomTopic(idx, target, arg1, adapter);
  if (builtinOut !== null) return builtinOut;
  const fileInfo = ckcLookupFileInfo(idx, target);
  if (!fileInfo) return null;
  if (opts?.skeleton) return renderFileSkeletonZoom(idx, fileInfo, hasContracts);
  const adrLines = formatPathGovernanceLines(idx, fileInfo.file).slice(1);
  return renderSingleFileZoom(fileInfo, hasContracts, {
    adapterId: adapter.id,
    cliPrefix: adapter.cliPrefix,
    sharedGovLabel: adapter.sharedGovLabel,
    adrLines,
    cbmGraph: queryCbmFileGraph(idx.root, fileInfo.file)
  });
}

function ckcResolveSingleTarget(idx, adapter, target, arg1, opts, batchCtx = null) {
  const hasContracts = (idx.graph.nodes || []).length > 0;
  if (opts.source) return renderBoundedSourceSlice(idx, target);
  if (opts.decisions) return renderDecisionsZoom(idx, target, Boolean(opts.full), arg1 || '');
  if (target === 'all') return ckcResolveAllTarget(idx, adapter, Boolean(opts.stubs), hasContracts);
  if (!opts.stubs && !opts.trace) {
    const tf = ckcTryTopicOrFileZoom(idx, adapter, target, arg1, hasContracts, opts);
    if (tf !== null) return tf;
  }
  const dom = idx.domains.find((d) => d.step === target || d.id === target);
  const con = (idx.graph.nodes || []).find((c) => c.id === target);
  if (dom || con) {
    return renderDomainOrContract(dom, con, Boolean(opts.stubs), hasContracts, Boolean(batchCtx?.multiDomain), adapter.id === 'generic');
  }
  return (!opts.stubs && !ckcLooksLikeExplicitFilePath(target)) ? renderCbmSymbolZoom(idx, target, hasContracts, opts) : null;
}

function ckcFormatMissingZoomError(idx, target) {
  const stem = target.split('/').pop().replace(/\.[a-z0-9]+$/i, '').toLowerCase();
  const tokens = stem.split(/[-_.]+/).filter((t) => t.length >= 3);
  const cands = Object.keys(idx.fileHeaders).filter((f) => {
    const low = f.toLowerCase();
    return low.includes(stem) || (tokens.length > 0 && tokens.every((tk) => low.includes(tk)));
  }).slice(0, 5);
  const hint = cands.length > 0 ? `（仓库内相近真实路径：${cands.join(', ')}）` : '';
  return `未找到匹配目录组编号、文件路径或图谱符号：${target}${hint}`;
}

function ckcRunZoomTargetLoop(idx, adapter, targets, opts) {
  const chunks = [], errors = [];
  const domHits = targets.filter((t) => idx.domains.some((d) => d.step === t || d.id === t)).length;
  const batchCtx = { multiDomain: domHits > 1 };
  for (let i = 0; i < targets.length; i++) {
    const cleanT = targets[i].replace(/^\.\//, '');
    const canTakeFilter = !opts.source && (cleanT === 'tests' || cleanT === 'gaps') && i + 1 < targets.length;
    const arg1 = (canTakeFilter && !ckcIsStandaloneZoomTarget(idx, targets[i + 1])) ? targets[++i] : '';
    const out = ckcResolveSingleTarget(idx, adapter, cleanT, arg1, opts, batchCtx);
    if (out !== null) chunks.push(out);
    else errors.push(ckcFormatMissingZoomError(idx, cleanT));
  }
  return { chunks, errors };
}

export function cmdZoom(projectRoot, opts = {}) {
  const budgetOpt = parseBudgetOption(opts.budget);
  if (!budgetOpt.ok) return { exitCode: 3, stderr: budgetOpt.stderr };
  const adapter = resolveCockpitAdapter(opts.adapter);
  const targets = Array.isArray(opts.targets) ? opts.targets : [];
  if (targets.length === 0) {
    return {
      exitCode: 3,
      stderr: `用法：${adapter.cliPrefix} zoom <组编号|文件路径[:起-止]|符号名|rules|tests|gaps|all> [更多目标...] [--skeleton] [--source] [--budget <n>]`
    };
  }
  if (opts.expectedSha256 !== undefined && (!opts.compact || !opts.source || targets.length !== 1
      || typeof opts.expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(opts.expectedSha256))) {
    return { exitCode: 3, stderr: '--expect-sha256 requires one compact source target and a lowercase SHA-256 digest' };
  }
  if (opts.evidence !== undefined && (typeof opts.evidence !== 'boolean' || (opts.evidence && (!opts.compact || !opts.source)))) {
    return { exitCode: 3, stderr: '--evidence requires compact source mode' };
  }
  if (opts.priorEvidenceId !== undefined && (!opts.compact || !opts.source || targets.length !== 1
      || typeof opts.priorEvidenceId !== 'string' || !SOURCE_EVIDENCE_ID.test(opts.priorEvidenceId))) {
    return { exitCode: 3, stderr: '--prior-evidence-id requires one compact source target and a valid evidence ID' };
  }
  if (opts.relocateIdentical !== undefined && (typeof opts.relocateIdentical !== 'boolean'
      || (opts.relocateIdentical && (!opts.priorEvidenceId || opts.expectedSha256)))) {
    return { exitCode: 3, stderr: '--relocate-identical requires --prior-evidence-id without --expect-sha256' };
  }
  if (opts.recoverSymbol !== undefined && (!opts.priorEvidenceId || opts.expectedSha256
      || typeof opts.recoverSymbol !== 'string' || !opts.recoverSymbol.trim())) {
    return { exitCode: 3, stderr: '--recover-symbol requires an exact symbol and --prior-evidence-id without --expect-sha256' };
  }
  if (opts.symbol !== undefined && (!opts.compact || (!opts.skeleton && !opts.source) || targets.length !== 1
      || opts.priorEvidenceId || typeof opts.symbol !== 'string' || !opts.symbol.trim())) {
    return { exitCode: 3, stderr: '--symbol requires one compact file target in skeleton or source mode, without prior evidence' };
  }
  if (opts.compact) {
    const budget = budgetOpt.value ?? 4000;
    if (opts.source) return renderCompactSource(projectRoot, targets, budget, opts);
    if (opts.skeleton) {
      return targets.length === 1
        ? renderCompactOutline(projectRoot, targets[0], budget, opts.symbol)
        : renderCompactMultiOutline(projectRoot, targets, budget, opts.symbol);
    }
    return { exitCode: 3, stderr: '--compact requires --source or --skeleton' };
  }
  if (targets[0] === 'impact') {
    return cmdImpact(projectRoot, { targets: targets.slice(1), json: opts.json, budget: opts.budget, adapterId: adapter.id, cliPrefix: adapter.cliPrefix });
  }
  const idx = buildCockpitGraphIndex(projectRoot, { adapter });
  const resultOpts = { ...opts, cliPrefix: adapter.cliPrefix };
  if (opts.decisions) {
    const first = targets[0].replace(/^\.\//, '');
    const out = ckcResolveSingleTarget(idx, adapter, first, targets[1] || '', opts);
    if (out === null) return { exitCode: 1, stderr: ckcFormatMissingZoomError(idx, first) };
    return finalizeZoomCliResult(out, 0, null, targets, resultOpts, budgetOpt.value);
  }
  const { chunks, errors } = ckcRunZoomTargetLoop(idx, adapter, targets, opts);
  if (errors.length === 0) return finalizeZoomCliResult(chunks.join('\n\n'), 0, null, targets, resultOpts, budgetOpt.value);
  if (chunks.length === 0) return { exitCode: 1, stderr: errors.join('\n') };
  const partial = [...chunks, `=== [部分目标未命中告警 (${errors.length} 项)] ===\n${errors.map((e) => `  ✗ ${e}`).join('\n')}`].join('\n\n');
  return finalizeZoomCliResult(partial, 1, errors.join('\n'), targets, resultOpts, budgetOpt.value);
}
