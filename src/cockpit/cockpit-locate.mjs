// 任务描述直达定位命令（FTS 种子 + 入度阻尼个性化 PageRank + token 预算打包，<= 350 行）
import {
  buildFileSkeleton, estimateTokens, explainRank, getSeedMatchedTerms,
  listAnchorDependencies, loadRankGraph, openCbmGraphHandle,
  rankCandidatesTwoZone, scoreSeeds, searchWithRgFallback
} from '../core/index.mjs';
import { resolveCockpitAdapter } from './cockpit-index.mjs';
import { compactResponse, packCompactResults } from './cockpit-compact.mjs';

function clParsePosInt(raw, fallback, flagName) {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === true || raw === false || raw === '' || raw === null) {
    return { ok: false, stderr: `参数错误：--${flagName} 需要正整数。` };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    return { ok: false, stderr: `参数错误：--${flagName} 必须为正整数（收到 ${String(raw)}）。` };
  }
  return { ok: true, value: n };
}

function clResolveGroupInfo(adapter, file) {
  if (typeof adapter?.resolveFileGroup === 'function') {
    return adapter.resolveFileGroup(file);
  }
  const label = file.includes('/') ? file.slice(0, file.indexOf('/')) : 'root';
  return { ownerIds: [], contract: label };
}

function clResolveSkeletonBudget(budget) {
  return budget <= 300 ? 50 : 80;
}

function clFormatSkeletonLine(line) {
  const m = line.match(/^… \(已省略 (\d+) 行\)$/);
  return m ? `   … (+${m[1]} 骨架行)` : `   ${line}`;
}

function clReadSkeletonSummary(projectRoot, file, skelMaxTok) {
  const skel = buildFileSkeleton(projectRoot, file, { maxTokens: skelMaxTok });
  if (!skel || !skel.text) return ['   源码模块'];
  return skel.text.split('\n').map(clFormatSkeletonLine);
}

function clFormatReason(graph, seeds, file) {
  const exp = explainRank(graph, seeds, file);
  if (exp.seedTerms.length > 0) return `种子词: ${exp.seedTerms.slice(0, 5).join(', ')}`;
  if (exp.via.length > 0) return `经 ${exp.via[0].type} ← ${exp.via[0].from} 传播`;
  return '图谱关联传播';
}

function clBuildCandidate(projectRoot, graph, seeds, adapter, item, skelMaxTok) {
  const { ownerIds, contract } = clResolveGroupInfo(adapter, item.file);
  return {
    file: item.file,
    score: item.score,
    ownerIds,
    contract,
    skeletonLines: clReadSkeletonSummary(projectRoot, item.file, skelMaxTok),
    reason: clFormatReason(graph, seeds, item.file)
  };
}

function clFormatCandidateBlock(rankNum, cand) {
  return [
    `${rankNum}. ${cand.file} [${cand.score.toFixed(4)} | ${cand.contract}]`,
    ...cand.skeletonLines,
    `   依据: ${cand.reason}`
  ].join('\n');
}

function clBuildFooterLines(top1, adapter) {
  const cli = adapter?.cliPrefix || 'zoom-cockpit';
  return [
    '',
    '下一步：',
    `  1) ${cli} zoom ${top1.file} --skeleton`,
    `  2) ${cli} impact ${top1.file}`,
    `  3) ${cli} zoom ${top1.file} --source`
  ];
}

function clRenderLocateText(header, blocks, omitted, safeQuery, budget, footerLines) {
  const parts = [header, '', ...blocks];
  if (omitted > 0) {
    parts.push(`已省略 ${omitted} 个候选，展开：locate "${safeQuery}" --budget ${budget * 2}`);
  }
  parts.push(...footerLines);
  return parts.join('\n');
}

function clNoSeedResponse(query, json) {
  const suggestion = '请补充具体模块名、符号名或功能关键词（避免仅使用通用停用词）。';
  const msg = `未命中任何种子词：${query}\n建议：${suggestion}`;
  if (!json) return { exitCode: 1, stdout: msg };
  return {
    exitCode: 1,
    stdout: JSON.stringify({ query, seeds: [], results: [], omitted: 0, tokens: estimateTokens(msg), suggestion }, null, 2)
  };
}

function clBuildHeader(safeQuery, seedsCount, candCount, totalRanked, budget) {
  return `locate "${safeQuery}" · 种子 ${seedsCount} 文件 · 候选 ${candCount}/${totalRanked} (预算 ${budget} tok)`;
}

function clCalcMinBudget(candidates, safeQuery, seedsCount, totalRanked, footerLines, initialEst, projectRoot, skelMaxTok) {
  let est = Math.max(1, initialEst);
  let cand0 = candidates[0];
  let curSkelTok = skelMaxTok;
  for (let step = 0; step < 4; step++) {
    const targetSkelTok = clResolveSkeletonBudget(est);
    if (targetSkelTok !== curSkelTok) {
      curSkelTok = targetSkelTok;
      cand0 = { ...cand0, skeletonLines: clReadSkeletonSummary(projectRoot, cand0.file, curSkelTok) };
    }
    const header = clBuildHeader(safeQuery, seedsCount, candidates.length, totalRanked, est);
    const block0 = clFormatCandidateBlock(1, cand0);
    const text = clRenderLocateText(header, [block0], candidates.length - 1, safeQuery, est, footerLines);
    const next = estimateTokens(text);
    if (next <= est) break;
    est = next;
  }
  return est;
}

function clPackCandidates(candidates, header, safeQuery, budget, footerLines) {
  const kept = [];
  const keptBlocks = [];
  let minNeeded = 0;
  for (let i = 0; i < candidates.length; i++) {
    const block = clFormatCandidateBlock(i + 1, candidates[i]);
    const nextBlocks = [...keptBlocks, block];
    const nextOmitted = candidates.length - (kept.length + 1);
    const tentative = clRenderLocateText(header, nextBlocks, nextOmitted, safeQuery, budget, footerLines);
    const tok = estimateTokens(tentative);
    if (i === 0) minNeeded = tok;
    if (tok <= budget) {
      kept.push(candidates[i]);
      keptBlocks.push(block);
    } else {
      break;
    }
  }
  const omitted = candidates.length - kept.length;
  const renderedText = clRenderLocateText(header, keptBlocks, omitted, safeQuery, budget, footerLines);
  return { kept, omitted, renderedText, tokens: estimateTokens(renderedText), minNeeded };
}

function clRankCandidates(graph, seeds, alpha, k) {
  return rankCandidatesTwoZone(graph, seeds, { alpha, k });
}

function clCompactResults(graph, seeds, ranked, budget, extraFields = {}) {
  function compactCandidate({ file, score, via: dependency }) {
    if (dependency) return { file, score: Number(score.toFixed(6)), via: dependency };
    const { seedTerms, via } = graph
      ? explainRank(graph, seeds, file)
      : { seedTerms: getSeedMatchedTerms(seeds, file), via: [] };
    return {
      file,
      score: Number(score.toFixed(6)),
      ...(seedTerms.length ? { terms: seedTerms.slice(0, 5) } : (via[0] ? { via: via[0] } : {}))
    };
  }
  return packCompactResults(ranked.topSlice.map(compactCandidate), budget, {
    status: 'ok',
    total: ranked.total,
    ...extraFields
  });
}

function clLocateFromAnchor(projectRoot, graph, query, anchor, k, budget, handle) {
  const file = anchor.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  const neighbors = listAnchorDependencies(graph, file);
  if (!neighbors?.length) {
    const status = neighbors ? 'no_dependencies' : 'anchor_not_indexed';
    return compactResponse({ status, results: [], fallback: 'workspace_search' }, budget, 1);
  }
  const seeds = scoreSeeds(projectRoot, query, { handle, stableFtsTies: true, files: neighbors.map((item) => item.file) });
  const totalWeight = neighbors.reduce((sum, item) => sum + item.weight, 0);
  const ranked = neighbors.map(({ weight, ...item }) => ({
    ...item, score: (weight / totalWeight + (seeds.get(item.file) ?? 0)) / (seeds.size ? 2 : 1)
  }));
  ranked.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return clCompactResults(graph, seeds, { total: ranked.length, topSlice: ranked.slice(0, k) }, budget);
}

export function cmdLocate(projectRoot, opts = {}) {
  const adapter = resolveCockpitAdapter(opts.adapter);
  const query = String(opts.query || '').trim();
  if (!query) {
    return { exitCode: 3, stderr: `用法：${adapter.cliPrefix} locate "<任务描述>" [--budget <tok>] [--k <n>] [--json|--compact]` };
  }
  const budgetOpt = clParsePosInt(opts.budget, 4000, 'budget');
  if (!budgetOpt.ok) return { exitCode: 3, stderr: budgetOpt.stderr };
  const kOpt = clParsePosInt(opts.k, 15, 'k');
  if (!kOpt.ok) return { exitCode: 3, stderr: kOpt.stderr };
  if (opts.anchor !== undefined && (!opts.compact || typeof opts.anchor !== 'string' || !opts.anchor.trim())) {
    return { exitCode: 3, stderr: '--anchor requires --compact and an indexed repository-relative file' };
  }

  const handle = opts.compact ? openCbmGraphHandle(projectRoot) : undefined;
  const graph = loadRankGraph(projectRoot, { handle });
  if (!graph) {
    if (opts.anchor === undefined) {
      const rg = searchWithRgFallback(projectRoot, query, {
        k: kOpt.value,
        includeTests: Boolean(opts.includeTests),
        excludeFiles: opts.excludeSeen
      });
      if (rg) {
        if (!rg.topSlice.length) {
          if (opts.compact) return compactResponse({ status: 'no_candidates', mode: 'rg_fallback', results: [], fallback: 'workspace_search' }, budgetOpt.value, 1);
          return clNoSeedResponse(query, Boolean(opts.json));
        }
        if (opts.compact) return clCompactResults(null, rg.seeds, rg, budgetOpt.value, { mode: 'rg_fallback' });
        const skelMaxTok = clResolveSkeletonBudget(budgetOpt.value);
        const candidates = rg.topSlice.map((item) => {
          const { ownerIds, contract } = clResolveGroupInfo(adapter, item.file);
          const terms = getSeedMatchedTerms(rg.seeds, item.file);
          return {
            file: item.file, score: item.score, ownerIds, contract,
            skeletonLines: clReadSkeletonSummary(projectRoot, item.file, skelMaxTok),
            reason: terms.length ? `rg 降级 BM25 命中: ${terms.slice(0, 5).join(', ')}` : 'rg 降级匹配'
          };
        });
        const singleLineQuery = query.replace(/[\r\n\t]+/g, ' ').trim();
        const safeQuery = singleLineQuery.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const header = `${clBuildHeader(safeQuery, rg.seeds.size, candidates.length, rg.total, budgetOpt.value)} [rg_fallback]`;
        const footerLines = clBuildFooterLines(candidates[0], adapter);
        const packed = clPackCandidates(candidates, header, safeQuery, budgetOpt.value, footerLines);
        if (packed.kept.length === 0) {
          return { exitCode: 3, stderr: `参数错误：--budget ${budgetOpt.value} 过小，无法容纳 1 个降级候选。` };
        }
        const structuredResults = packed.kept.map(({ file, score, contract, reason }) => ({ file, score: Number(score.toFixed(6)), contract, reason }));
        if (!opts.json) return { exitCode: 0, stdout: packed.renderedText, results: structuredResults, tokens: packed.tokens, mode: 'rg_fallback' };
        return { exitCode: 0, stdout: JSON.stringify({ query, mode: 'rg_fallback', results: structuredResults, omitted: packed.omitted, tokens: packed.tokens }, null, 2), results: structuredResults, tokens: packed.tokens, mode: 'rg_fallback' };
      }
    }
    if (opts.compact) return compactResponse({ status: 'index_unavailable', fallback: 'workspace_search' }, budgetOpt.value, 3);
    return { exitCode: 3, stderr: `缺少 CBM 图谱索引（codebase-memory-mcp 未就绪），请先运行 ${adapter.cliPrefix} setup 安装图谱引擎。` };
  }
  if (opts.anchor !== undefined) return clLocateFromAnchor(projectRoot, graph, query, opts.anchor, kOpt.value, budgetOpt.value, handle);
  const seeds = scoreSeeds(projectRoot, query, {
    handle,
    stableFtsTies: opts.compact,
    includeTests: Boolean(opts.includeTests),
    excludeFiles: opts.excludeSeen
  });
  const ranked = seeds.size > 0 ? clRankCandidates(graph, seeds, opts.alpha ?? 0.65, kOpt.value) : null;
  if (!ranked?.topSlice.length) {
    if (opts.compact) return compactResponse({ status: 'no_candidates', results: [], fallback: 'workspace_search' }, budgetOpt.value, 1);
    return clNoSeedResponse(query, Boolean(opts.json));
  }
  if (opts.compact) return clCompactResults(graph, seeds, ranked, budgetOpt.value);

  const skelMaxTok = clResolveSkeletonBudget(budgetOpt.value);
  const candidates = ranked.topSlice.map((item) => clBuildCandidate(projectRoot, graph, seeds, adapter, item, skelMaxTok));
  const singleLineQuery = query.replace(/[\r\n\t]+/g, ' ').trim();
  const safeQuery = singleLineQuery.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const header = clBuildHeader(safeQuery, seeds.size, candidates.length, ranked.total, budgetOpt.value);
  const footerLines = clBuildFooterLines(candidates[0], adapter);
  const packed = clPackCandidates(candidates, header, safeQuery, budgetOpt.value, footerLines);
  if (packed.kept.length === 0) {
    const minNeeded = clCalcMinBudget(candidates, safeQuery, seeds.size, ranked.total, footerLines, packed.minNeeded, projectRoot, skelMaxTok);
    return {
      exitCode: 3,
      stderr: `参数错误：--budget ${budgetOpt.value} 过小，当前检索结果至少需要约 ${minNeeded} tok 以容纳 1 个候选。`
    };
  }

  const seedList = [...seeds.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f]) => f);
  const structuredResults = packed.kept.map(({ file, score, contract, reason }) => ({ file, score: Number(score.toFixed(6)), contract, reason }));
  if (!opts.json) {
    return { exitCode: 0, stdout: packed.renderedText, results: structuredResults, tokens: packed.tokens };
  }
  return { exitCode: 0, stdout: JSON.stringify({ query, seeds: seedList, results: structuredResults, omitted: packed.omitted, tokens: packed.tokens }, null, 2), results: structuredResults, tokens: packed.tokens };
}
