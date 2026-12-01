// Task-semantic codebase localization command (SQLite FTS5 + Symbol-Level IDF-PPR + Unweighted Cormack RRF(k=60) + Token budget packer)
import {
  analyzeImpactRadar, buildFileSkeleton, buildLightweightRankGraph, buildPrecisionContextPack,
  checkLocalModelsStatus, estimateTokens, explainRank, extractQuerySignals, getLastCbmDiagnostic,
  getSeedMatchedTerms, getSeedMeta, isLocalModelsRuntimeEnabled, listAnchorNeighborhood,
  loadRankGraph, openCbmGraphHandle, rankCandidatesRrf, rankFileSymbols, rerankCandidatesLocal,
  rerankCandidatesWithApi, resolveLocateCbmTimeoutMs, resolveRerankerConfig,
  scoreGitCommitHistoryChannel, scoreSeeds, scoreSymbolSeeds, searchRepoStaticSemantic,
  searchWithRgFallback, tokenizeRankQuery
} from '../core/index.mjs';
import { resolveCockpitAdapter } from './cockpit-index.mjs';
import { compactResponse, packCompactResults } from './cockpit-compact.mjs';

const VALID_INTENTS = new Set(['auto', 'explore', 'test', 'impact', 'trace']);
const TEST_INTENT_RE = /\b(?:pytest|vitest|jest|failing\s+(?:unit\s+)?tests?)\b|^(?:\s*(?:find|locate|where(?:\s+are)?|which|run|show)\s+)?(?:the\s+)?(?:unit\s+)?tests?\b|测试|单测|用例/i;
const CORMACK_RRF_K = 60;
const STANDARD_PPR_ALPHA = 0.15;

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

function clClassifyEmptyReason(query, signals) {
  const modelStatus = checkLocalModelsStatus();
  const hasPath = Boolean(
    signals?.explicitPaths?.length || signals?.stackFiles?.length || signals?.basenames?.length
  );
  const terms = tokenizeRankQuery(query);
  if (terms.length === 0 && !hasPath) {
    return {
      emptyReason: 'query_no_indexable_tokens',
      localModelsReady: Boolean(modelStatus.ready),
      suggestion: '查询仅包含停用词或过短字符，请补充模块名、符号名、文件名或功能关键词。'
    };
  }
  if (signals?.hasCjk && !modelStatus.staticEmbed?.ready) {
    return {
      emptyReason: 'cross_lingual_needs_models',
      localModelsReady: false,
      suggestion: '检测到跨语言中文查询且仓库未命中同义英文词根；建议运行 zoom-cockpit setup 安装本地离线多语言 ONNX 模型以启用跨语言语义对齐。'
    };
  }
  return {
    emptyReason: 'zero_corpus_overlap',
    localModelsReady: Boolean(modelStatus.ready),
    suggestion: '查询词在当前代码库源码中零重合，请核对符号拼写、确认目标仓库路径，或改用更宽泛的模块/领域术语。'
  };
}

function clBuildEmptyLocateResponse(query, signals, opts, budget, extraFields = {}) {
  const diag = clClassifyEmptyReason(query, signals);
  if (opts.compact) {
    const richPayload = {
      status: 'no_candidates',
      ...extraFields,
      emptyReason: diag.emptyReason,
      localModelsReady: diag.localModelsReady,
      results: [],
      fallback: 'workspace_search'
    };
    const richStr = JSON.stringify(richPayload);
    if (estimateTokens(richStr) <= budget) {
      return { exitCode: 1, stdout: richStr, emptyReason: diag.emptyReason };
    }
    return compactResponse({ status: 'no_candidates', ...extraFields, results: [], fallback: 'workspace_search' }, budget, 1);
  }
  const msg = `未命中任何候选文件 (${diag.emptyReason})：${query}\n建议：${diag.suggestion}`;
  if (!opts.json) {
    return { exitCode: 1, stdout: msg, emptyReason: diag.emptyReason };
  }
  return {
    exitCode: 1,
    emptyReason: diag.emptyReason,
    stdout: JSON.stringify({
      status: 'no_candidates',
      emptyReason: diag.emptyReason,
      localModelsReady: diag.localModelsReady,
      ...extraFields,
      query,
      seeds: [],
      results: [],
      omitted: 0,
      tokens: estimateTokens(msg),
      suggestion: diag.suggestion
    }, null, 2)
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

function clRankCandidates(graph, seeds, alpha, k, opts = {}) {
  return rankCandidatesRrf(graph, {
    seeds,
    symbolRanked: opts.symbolRanked || null,
    semanticRanked: opts.semanticRanked || null,
    commitRanked: opts.commitRanked || null,
    signals: opts.signals || null,
    intent: opts.intent || 'explore',
    alpha,
    k,
    excludeFiles: opts.excludeFiles || null,
    includeAux: Boolean(opts.includeAux)
  });
}

function clResolveIntent(query, opts, signals = null) {
  const raw = opts.intent === undefined ? 'auto' : String(opts.intent).trim().toLowerCase();
  if (!VALID_INTENTS.has(raw)) {
    return { ok: false, stderr: `参数错误：--intent 仅支持 auto|explore|test|impact|trace（收到 ${String(opts.intent)}）。` };
  }
  const changed = Array.isArray(opts.changed)
    ? opts.changed.map((f) => String(f || '').trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean)
    : [];
  const inferred = raw === 'auto'
    ? (changed.length > 0
      ? 'impact'
      : (TEST_INTENT_RE.test(query) ? 'test' : (signals?.hasStackTrace ? 'trace' : 'explore')))
    : raw;
  const includeTests = Boolean(opts.includeTests) || inferred === 'test' || inferred === 'impact';
  return { ok: true, intent: inferred, includeTests, changed };
}

/**
 * Fuses changed-file downstream callers and <=3-hop impact tests with base RRF ranking
 * using unweighted Cormack RRF(k=60) rather than arbitrary score multipliers.
 */
function clMergeChangedImpact(projectRoot, changed, ranked, k, handle) {
  if (!changed.length) return ranked;
  const impact = analyzeImpactRadar(projectRoot, changed, { handle, includeTestCalls: true });
  if (impact.exitCode !== 0) return ranked;
  const baseList = ranked?.topSlice ? [...ranked.topSlice] : [];
  const origin = changed[0];

  const impactOrder = [];
  const impactVia = new Map();
  const pushImpact = (file, type) => {
    const norm = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm || impactVia.has(norm)) return;
    impactVia.set(norm, { from: origin, type });
    impactOrder.push(norm);
  };
  for (const t of impact.affectedTests || []) pushImpact(t.file, 'test_impact');
  for (const t of impact.multiHopTests || []) pushImpact(t.file, t.testCall ? 'test_call_path' : 'reverse_import_test');
  for (const p of impact.affectedProdFiles || []) pushImpact(p.file, 'impact_caller');
  for (const t of impact.transitiveTests || []) pushImpact(t.file, 'inferred_test');

  if (impactOrder.length === 0) return ranked;

  const baseByFile = new Map(baseList.map((item, i) => [item.file, { item, rank: i + 1 }]));
  const impRankByFile = new Map(impactOrder.map((f, i) => [f, i + 1]));
  const allFiles = new Set([...baseByFile.keys(), ...impRankByFile.keys()]);

  const merged = [];
  for (const file of allFiles) {
    const bRec = baseByFile.get(file);
    const rImp = impRankByFile.get(file);
    let score = bRec ? bRec.item.score : 0;
    if (rImp) score += 1 / (CORMACK_RRF_K + rImp);
    merged.push({
      ...(bRec ? bRec.item : { file, zone: 'graph' }),
      score: Number(score.toFixed(6)),
      ...(bRec?.item?.via ? {} : (impactVia.has(file) ? { via: impactVia.get(file) } : {}))
    });
  }
  merged.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return {
    ...ranked,
    total: Math.max(ranked?.total || 0, merged.length),
    topSlice: merged.slice(0, k)
  };
}

function clCompactResults(projectRoot, handle, graph, seeds, ranked, budget, query, opts = {}, extraFields = {}) {
  const seedMeta = seeds ? getSeedMeta(seeds) : null;
  const functionsByFile = seedMeta?.functionsByFile || null;
  const pprSymbolsByFile = ranked?.pprSymbolsByFile || null;

  function compactCandidate({ file, score, via: dependency }) {
    const base = dependency
      ? { file, score: Number(score.toFixed(6)), via: dependency }
      : (() => {
          const { seedTerms, via } = graph
            ? explainRank(graph, seeds, file)
            : { seedTerms: getSeedMatchedTerms(seeds, file), via: [] };
          return {
            file,
            score: Number(score.toFixed(6)),
            ...(seedTerms.length ? { terms: seedTerms.slice(0, 5) } : (via[0] ? { via: via[0] } : {}))
          };
        })();
    if (opts.withSymbols) {
      const syms = rankFileSymbols(projectRoot, file, query, {
        handle,
        functionsByFile,
        pprSymbolsByFile,
        limit: 3
      }).map(({ name, label, startLine, endLine }) => ({ name, label, startLine, endLine }));
      if (syms.length > 0) base.symbols = syms;
    }
    return base;
  }

  return packCompactResults(ranked.topSlice.map(compactCandidate), budget, {
    status: 'ok',
    total: ranked.total,
    ...extraFields
  });
}

function clLocateFromAnchor(projectRoot, graph, query, anchor, k, budget, handle, opts = {}) {
  const direction = opts.anchorMode === 'both' ? 'both' : 'outgoing';
  const file = anchor.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  const neighbors = listAnchorNeighborhood(graph, file, { direction });
  if (!neighbors?.length) {
    const status = neighbors ? 'no_dependencies' : 'anchor_not_indexed';
    if (direction === 'both') {
      const seeds = scoreSeeds(projectRoot, query, {
        handle,
        stableFtsTies: true,
        includeTests: Boolean(opts.includeTests),
        excludeFiles: opts.excludeSeen
      });
      const symRes = handle
        ? scoreSymbolSeeds(handle, query, graph.files, {
            stableFtsTies: true,
            includeTests: Boolean(opts.includeTests),
            excludeFiles: opts.excludeSeen
          })
        : { ranked: [] };
      const ranked = (seeds.size > 0 || symRes.ranked.length > 0)
        ? clRankCandidates(graph, seeds, opts.alpha ?? STANDARD_PPR_ALPHA, k, {
            symbolRanked: symRes.ranked,
            excludeFiles: opts.excludeSeen
          })
        : null;
      if (ranked?.topSlice.length) {
        return clCompactResults(projectRoot, handle, graph, seeds, ranked, budget, query, opts, { anchorFallback: status });
      }
    }
    return compactResponse({ status, results: [], fallback: 'workspace_search' }, budget, 1);
  }
  const seeds = scoreSeeds(projectRoot, query, { handle, stableFtsTies: true, files: neighbors.map((item) => item.file) });
  // Fuse neighbor edge weight rank and lexical seed rank via unweighted Cormack RRF(k=60)
  const weightOrder = [...neighbors].sort((a, b) => b.weight - a.weight || a.file.localeCompare(b.file));
  const weightRank = new Map(weightOrder.map((n, i) => [n.file, i + 1]));
  const seedOrder = [...seeds.entries()]
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const seedRank = new Map(seedOrder.map(([f], i) => [f, i + 1]));

  const ranked = neighbors.map(({ weight: _w, ...item }) => {
    const rEdge = weightRank.get(item.file) || neighbors.length;
    const rSeed = seedRank.get(item.file);
    const score = (1 / (CORMACK_RRF_K + rEdge)) + (rSeed ? 1 / (CORMACK_RRF_K + rSeed) : 0);
    return { ...item, score };
  });
  ranked.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return clCompactResults(projectRoot, handle, graph, seeds, { total: ranked.length, topSlice: ranked.slice(0, k) }, budget, query, opts);
}

function clComputeLocatePlan(projectRoot, opts, poolKOverride = null, { deferEmptyToSemantic = false } = {}) {
  const t0 = performance.now();
  const adapter = resolveCockpitAdapter(opts.adapter);
  const query = String(opts.query || '').trim();
  if (!query) {
    return { earlyResponse: { exitCode: 3, stderr: `用法：${adapter.cliPrefix} locate "<任务描述>" [--budget <tok>] [--k <n>] [--json|--compact]` } };
  }
  const budgetOpt = clParsePosInt(opts.budget, 4000, 'budget');
  if (!budgetOpt.ok) return { earlyResponse: { exitCode: 3, stderr: budgetOpt.stderr } };
  const kOpt = clParsePosInt(opts.k, 15, 'k');
  if (!kOpt.ok) return { earlyResponse: { exitCode: 3, stderr: kOpt.stderr } };
  if (opts.anchor !== undefined && (!opts.compact || typeof opts.anchor !== 'string' || !opts.anchor.trim())) {
    return { earlyResponse: { exitCode: 3, stderr: '--anchor requires --compact and an indexed repository-relative file' } };
  }
  if (opts.anchorMode !== undefined && opts.anchorMode !== 'outgoing' && opts.anchorMode !== 'both') {
    return { earlyResponse: { exitCode: 3, stderr: '--anchor-mode must be outgoing or both' } };
  }
  const signals = extractQuerySignals(query);
  const intentOpt = clResolveIntent(query, opts, signals);
  if (!intentOpt.ok) return { earlyResponse: { exitCode: 3, stderr: intentOpt.stderr } };

  const effectiveK = poolKOverride ? Math.max(kOpt.value, poolKOverride) : kOpt.value;
  const cbmTimeoutMs = resolveLocateCbmTimeoutMs();
  const handle = openCbmGraphHandle(projectRoot, { timeoutMs: cbmTimeoutMs });
  const graph = loadRankGraph(projectRoot, { handle, includeTests: intentOpt.includeTests, timeoutMs: cbmTimeoutMs });
  if (!graph) {
    const degradedReason = getLastCbmDiagnostic()?.reason || 'cbm_unavailable';
    if (opts.anchor === undefined || opts.anchorMode === 'both') {
      const rg = searchWithRgFallback(projectRoot, query, {
        k: effectiveK,
        signals,
        includeTests: intentOpt.includeTests,
        excludeFiles: opts.excludeSeen,
        intent: intentOpt.intent
      });
      if (rg) {
        let rgRanked = rg;
        let liteGraph = null;
        const commitRanked = scoreGitCommitHistoryChannel(
          projectRoot,
          tokenizeRankQuery(signals?.purifiedQuery || query),
          rg.files
        );
        if (rg.files.length > 0 && rg.files.length <= 2500 && (rg.seeds.size > 0 || commitRanked.length > 0 || deferEmptyToSemantic)) {
          liteGraph = buildLightweightRankGraph(projectRoot, rg.files, { includeTests: intentOpt.includeTests });
          if (rg.seeds.size > 0 || commitRanked.length > 0) {
            rgRanked = clRankCandidates(liteGraph, rg.seeds, opts.alpha ?? STANDARD_PPR_ALPHA, effectiveK, {
              commitRanked,
              signals,
              intent: intentOpt.intent,
              excludeFiles: opts.excludeSeen,
              includeAux: Boolean(opts.includeAux)
            });
          }
        }
        const mergedRg = clMergeChangedImpact(projectRoot, intentOpt.changed, rgRanked, effectiveK, null);
        if (!mergedRg.topSlice.length && !deferEmptyToSemantic) {
          return {
            earlyResponse: clBuildEmptyLocateResponse(query, signals, opts, budgetOpt.value, {
              mode: 'rg_fallback',
              degraded: true,
              degradedReason
            })
          };
        }
        return {
          t0, adapter, query, budget: budgetOpt.value, k: kOpt.value, effectiveK, intentOpt, signals,
          handle: null, graph: liteGraph, candidateFiles: rg.files, symRanked: [], commitRanked,
          seeds: rg.seeds, ranked: mergedRg, isFallback: true, degradedReason,
          anchorFallback: opts.anchor !== undefined ? 'index_unavailable' : undefined,
          elapsedMs: Number((performance.now() - t0).toFixed(2))
        };
      }
    }
    return {
      earlyResponse: opts.compact
        ? compactResponse({ status: 'index_unavailable', degraded: true, degradedReason, fallback: 'workspace_search' }, budgetOpt.value, 3)
        : { exitCode: 3, stderr: `缺少 CBM 图谱索引（${degradedReason}），请先运行 ${adapter.cliPrefix} setup 安装图谱引擎。` }
    };
  }
  if (opts.anchor !== undefined) {
    return {
      earlyResponse: clLocateFromAnchor(projectRoot, graph, query, opts.anchor, kOpt.value, budgetOpt.value, handle, {
        ...opts,
        includeTests: intentOpt.includeTests
      })
    };
  }
  const seeds = scoreSeeds(projectRoot, query, {
    handle,
    files: graph.files,
    signals,
    includeFts: false,
    stableFtsTies: opts.compact,
    includeTests: intentOpt.includeTests,
    includeAux: Boolean(opts.includeAux),
    excludeFiles: opts.excludeSeen,
    intent: intentOpt.intent
  });
  const symRes = handle
    ? scoreSymbolSeeds(handle, query, graph.files, {
        signals,
        stableFtsTies: opts.compact,
        includeTests: intentOpt.includeTests,
        includeAux: Boolean(opts.includeAux),
        excludeFiles: opts.excludeSeen
      })
    : { ranked: [] };
  const commitRanked = scoreGitCommitHistoryChannel(
    projectRoot,
    tokenizeRankQuery(signals?.purifiedQuery || query),
    graph.files
  );
  let ranked = (seeds.size > 0 || symRes.ranked.length > 0 || commitRanked.length > 0 || signals.explicitPaths.length > 0 || signals.stackFiles.length > 0)
    ? clRankCandidates(graph, seeds, opts.alpha ?? STANDARD_PPR_ALPHA, effectiveK, {
        symbolRanked: symRes.ranked,
        commitRanked,
        signals,
        intent: intentOpt.intent,
        excludeFiles: opts.excludeSeen,
        includeAux: Boolean(opts.includeAux)
      })
    : null;
  if (intentOpt.changed.length > 0) {
    ranked = clMergeChangedImpact(projectRoot, intentOpt.changed, ranked, effectiveK, handle);
  }
  if (!ranked?.topSlice.length && !deferEmptyToSemantic) {
    return {
      earlyResponse: clBuildEmptyLocateResponse(query, signals, opts, budgetOpt.value)
    };
  }
  return {
    t0, adapter, query, budget: budgetOpt.value, k: kOpt.value, effectiveK, intentOpt, signals,
    handle, graph, candidateFiles: graph.files, symRanked: symRes.ranked, commitRanked,
    seeds, ranked: ranked || { total: 0, topSlice: [], pprSymbolsByFile: new Map() }, isFallback: false,
    elapsedMs: Number((performance.now() - t0).toFixed(2))
  };
}

function clBuildDiagnostics(projectRoot, plan, trimmedSlice, extraMeta = {}) {
  const { query, intentOpt, signals, handle, graph, seeds, ranked, isFallback, elapsedMs } = plan;
  const seedMeta = seeds ? getSeedMeta(seeds) : null;
  const functionsByFile = seedMeta?.functionsByFile || null;
  const pprSymbolsByFile = ranked?.pprSymbolsByFile || null;
  const modelStatus = checkLocalModelsStatus();

  return {
    engine: isFallback ? (graph ? 'fts5_repomap_lite' : 'fts5_rg_fallback') : 'cbm_symbol_ppr_fts5',
    intent: intentOpt.intent,
    regime: signals?.regime || 'NL',
    includeTests: intentOpt.includeTests,
    elapsedMs: elapsedMs ?? 0,
    indexedFiles: graph?.files?.length || trimmedSlice.length,
    indexedSymbols: graph?.symGraph?.symNodes?.length || 0,
    localModelsReady: modelStatus.ready,
    semanticModel: extraMeta.semanticModel || null,
    rerankModel: extraMeta.rerankModel || null,
    signals: {
      regime: signals?.regime || 'NL',
      hasStackTrace: Boolean(signals?.hasStackTrace),
      explicitPaths: signals?.explicitPaths || [],
      stackFiles: signals?.stackFiles || [],
      stackFrames: (signals?.stackFrames || []).slice(0, 8),
      entities: [...(signals?.entityWhole || [])].slice(0, 12)
    },
    candidates: trimmedSlice.map((item, idx) => {
      const exp = graph ? explainRank(graph, seeds, item.file) : { isSeed: true, seedTerms: getSeedMatchedTerms(seeds, item.file), via: [] };
      const topSymbols = rankFileSymbols(projectRoot, item.file, query, {
        handle,
        functionsByFile,
        pprSymbolsByFile,
        limit: 3
      });
      return {
        rank: idx + 1,
        file: item.file,
        rrfScore: Number(item.score.toFixed(6)),
        zone: item.zone || 'direct',
        seen: Boolean(item.seen),
        channels: item.channels || {
          ftsRank: idx + 1,
          symbolRank: null,
          semanticRank: null,
          graphRank: null,
          structuredRank: null,
          companionRank: null,
          ppr: 0
        },
        matchedTerms: exp.seedTerms.slice(0, 6),
        via: exp.via[0] || item.via || null,
        topSymbols
      };
    })
  };
}

function clAttachContextPackIfRequested(res, projectRoot, plan, opts, trimmedSlice) {
  if (!opts.contextPack || res.exitCode !== 0 || !trimmedSlice.length) return res;
  const seedMeta = plan.seeds ? getSeedMeta(plan.seeds) : null;
  const packBudget = opts.budget !== undefined ? Math.max(1200, Number(opts.budget) || 4000) : 3600;
  const pack = buildPrecisionContextPack(projectRoot, plan.query, trimmedSlice, {
    handle: plan.handle,
    functionsByFile: seedMeta?.functionsByFile || null,
    pprSymbolsByFile: plan.ranked?.pprSymbolsByFile || null,
    tokenBudget: packBudget
  });
  if (!pack) return res;
  if (opts.compact || opts.json) {
    try {
      const parsed = JSON.parse(res.stdout);
      parsed.contextPack = pack;
      const stdout = opts.compact ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2);
      return { ...res, stdout, contextPack: pack };
    } catch {
      return { ...res, contextPack: pack };
    }
  }
  return {
    ...res,
    stdout: `${res.stdout}\n\n${pack.text}`,
    contextPack: pack
  };
}

function clRenderLocatePlan(projectRoot, plan, opts, extraMeta = {}) {
  const { adapter, query, budget, k, intentOpt, handle, graph, seeds, ranked, isFallback, anchorFallback } = plan;
  const trimmedSlice = ranked.topSlice.slice(0, k);
  const trimmedRanked = { ...ranked, topSlice: trimmedSlice };
  const diagnosticsObj = opts.diagnostics ? { diagnostics: clBuildDiagnostics(projectRoot, plan, trimmedSlice, extraMeta) } : {};

  if (isFallback) {
    const degradedReason = plan.degradedReason || 'cbm_unavailable';
    const compactExtra = {
      mode: 'rg_fallback',
      degraded: true,
      degradedReason,
      ...(intentOpt.intent !== 'explore' ? { intent: intentOpt.intent } : {}),
      ...(anchorFallback ? { anchorFallback } : {}),
      ...extraMeta
    };
    if (opts.compact) {
      const res = clCompactResults(projectRoot, null, graph, seeds, trimmedRanked, budget, query, opts, compactExtra);
      return clAttachContextPackIfRequested({ ...res, ...diagnosticsObj }, projectRoot, plan, opts, trimmedSlice);
    }
    const skelMaxTok = clResolveSkeletonBudget(budget);
    const candidates = trimmedRanked.topSlice.map((item) => {
      const { ownerIds, contract } = clResolveGroupInfo(adapter, item.file);
      const terms = getSeedMatchedTerms(seeds, item.file);
      return {
        file: item.file, score: item.score, ownerIds, contract,
        skeletonLines: clReadSkeletonSummary(projectRoot, item.file, skelMaxTok),
        reason: terms.length ? `FTS5 降级命中: ${terms.slice(0, 5).join(', ')}` : 'FTS5 降级匹配'
      };
    });
    const singleLineQuery = query.replace(/[\r\n\t]+/g, ' ').trim();
    const safeQuery = singleLineQuery.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const tag = extraMeta.reranked ? ` [rg_fallback:${degradedReason}+rerank]` : ` [rg_fallback:${degradedReason}]`;
    const header = `${clBuildHeader(safeQuery, seeds.size, candidates.length, trimmedRanked.total, budget)}${tag}`;
    const footerLines = clBuildFooterLines(candidates[0], adapter);
    const packed = clPackCandidates(candidates, header, safeQuery, budget, footerLines);
    if (packed.kept.length === 0) {
      return { exitCode: 3, stderr: `参数错误：--budget ${budget} 过小，无法容纳 1 个降级候选。` };
    }
    const structuredResults = packed.kept.map(({ file, score, contract, reason }) => ({ file, score: Number(score.toFixed(6)), contract, reason }));
    const rawOut = !opts.json
      ? { exitCode: 0, stdout: packed.renderedText, results: structuredResults, tokens: packed.tokens, mode: 'rg_fallback', degraded: true, degradedReason, ...extraMeta, ...diagnosticsObj }
      : { exitCode: 0, stdout: JSON.stringify({ query, mode: 'rg_fallback', degraded: true, degradedReason, ...extraMeta, results: structuredResults, omitted: packed.omitted, tokens: packed.tokens }, null, 2), results: structuredResults, tokens: packed.tokens, mode: 'rg_fallback', degraded: true, degradedReason, ...extraMeta, ...diagnosticsObj };
    return clAttachContextPackIfRequested(rawOut, projectRoot, plan, opts, trimmedSlice);
  }

  const extraCompact = { ...(intentOpt.intent !== 'explore' ? { intent: intentOpt.intent } : {}), ...extraMeta };
  if (opts.compact) {
    const res = clCompactResults(projectRoot, handle, graph, seeds, trimmedRanked, budget, query, opts, extraCompact);
    return clAttachContextPackIfRequested({ ...res, ...diagnosticsObj }, projectRoot, plan, opts, trimmedSlice);
  }

  const skelMaxTok = clResolveSkeletonBudget(budget);
  const candidates = trimmedRanked.topSlice.map((item) => clBuildCandidate(projectRoot, graph, seeds, adapter, item, skelMaxTok));
  const singleLineQuery = query.replace(/[\r\n\t]+/g, ' ').trim();
  const safeQuery = singleLineQuery.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const headerTag = extraMeta.reranked ? ' [rerank]' : '';
  const header = `${clBuildHeader(safeQuery, seeds.size, candidates.length, trimmedRanked.total, budget)}${headerTag}`;
  const footerLines = clBuildFooterLines(candidates[0], adapter);
  const packed = clPackCandidates(candidates, header, safeQuery, budget, footerLines);
  if (packed.kept.length === 0) {
    const minNeeded = clCalcMinBudget(candidates, safeQuery, seeds.size, trimmedRanked.total, footerLines, packed.minNeeded, projectRoot, skelMaxTok);
    return {
      exitCode: 3,
      stderr: `参数错误：--budget ${budget} 过小，当前检索结果至少需要约 ${minNeeded} tok 以容纳 1 个候选。`
    };
  }

  const seedList = [...seeds.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f]) => f);
  const structuredResults = packed.kept.map(({ file, score, contract, reason }) => ({ file, score: Number(score.toFixed(6)), contract, reason }));
  const rawOut = !opts.json
    ? { exitCode: 0, stdout: packed.renderedText, results: structuredResults, tokens: packed.tokens, ...extraMeta, ...diagnosticsObj }
    : { exitCode: 0, stdout: JSON.stringify({ query, ...extraMeta, seeds: seedList, results: structuredResults, omitted: packed.omitted, tokens: packed.tokens }, null, 2), results: structuredResults, tokens: packed.tokens, ...extraMeta, ...diagnosticsObj };
  return clAttachContextPackIfRequested(rawOut, projectRoot, plan, opts, trimmedSlice);
}

export function cmdLocate(projectRoot, opts = {}) {
  const plan = clComputeLocatePlan(projectRoot, opts);
  if (plan.earlyResponse) return plan.earlyResponse;
  return clRenderLocatePlan(projectRoot, plan, opts);
}

export async function cmdLocateAsync(projectRoot, opts = {}) {
  const extCfg = resolveRerankerConfig(opts);
  const localEnabled = isLocalModelsRuntimeEnabled(opts);
  const modelStatus = localEnabled ? checkLocalModelsStatus() : { ready: false, staticEmbed: { ready: false }, crossReranker: { ready: false } };
  const useSemanticRecall = Boolean(localEnabled && modelStatus.staticEmbed.ready && opts.semanticRecall !== false);
  const useLocalRerank = Boolean(localEnabled && modelStatus.crossReranker.ready && opts.rerank !== false);
  const useExternalRerank = Boolean(extCfg.enabled && (opts.rerankerUrl || process.env.COCKPIT_RERANKER_URL));

  if (!useSemanticRecall && !useLocalRerank && !useExternalRerank) {
    return cmdLocate(projectRoot, opts);
  }

  const poolK = (useLocalRerank || useExternalRerank)
    ? Math.max(25, Number(opts.rerankTop) || (useExternalRerank ? extCfg.topN : 20))
    : 30;
  const plan = clComputeLocatePlan(projectRoot, opts, poolK, { deferEmptyToSemantic: useSemanticRecall });
  if (plan.earlyResponse) return plan.earlyResponse;

  let activeRanked = plan.ranked;
  const extraMeta = {};

  // Stage 2B: 100% Local Offline Multilingual Static Embedding Recall (`potion-multilingual-128m-onnx`)
  if (useSemanticRecall && Array.isArray(plan.candidateFiles) && plan.candidateFiles.length > 0) {
    const semRes = await searchRepoStaticSemantic(
      projectRoot,
      plan.signals?.purifiedQuery || plan.query,
      plan.candidateFiles,
      { excludeFiles: opts.excludeSeen, topK: 120 }
    );
    if (semRes.applied && semRes.ranked.length > 0) {
      extraMeta.semanticModel = semRes.model;
      let fused = clRankCandidates(plan.graph, plan.seeds, opts.alpha ?? STANDARD_PPR_ALPHA, plan.effectiveK, {
        symbolRanked: plan.symRanked,
        semanticRanked: semRes.ranked,
        commitRanked: plan.commitRanked,
        signals: plan.signals,
        intent: plan.intentOpt.intent,
        excludeFiles: opts.excludeSeen,
        includeAux: Boolean(opts.includeAux)
      });
      if (plan.intentOpt.changed.length > 0) {
        fused = clMergeChangedImpact(projectRoot, plan.intentOpt.changed, fused, plan.effectiveK, plan.handle);
      }
      activeRanked = fused;
    }
  }

  if (!activeRanked?.topSlice?.length) {
    return clBuildEmptyLocateResponse(
      plan.query,
      plan.signals,
      opts,
      plan.budget,
      plan.isFallback ? { mode: 'rg_fallback', degraded: true, degradedReason: plan.degradedReason || 'cbm_unavailable' } : {}
    );
  }

  // Stage 4: Cross-Encoder Reranking (Local ONNX INT8 default when installed, or explicit external endpoint)
  if (useExternalRerank) {
    const rr = await rerankCandidatesWithApi(projectRoot, plan.query, activeRanked.topSlice, {
      ...opts,
      rerank: true,
      rerankTop: extCfg.topN,
      handle: plan.handle
    });
    activeRanked = { ...activeRanked, topSlice: rr.candidates };
    if (rr.applied) {
      extraMeta.reranked = true;
      extraMeta.rerankModel = rr.model;
    } else if (rr.rerankFallbackReason) {
      extraMeta.rerankFallbackReason = rr.rerankFallbackReason;
    }
  } else if (useLocalRerank) {
    const rr = await rerankCandidatesLocal(
      projectRoot,
      plan.signals?.purifiedQuery || plan.query,
      activeRanked.topSlice,
      {
        ...opts,
        rerankTop: Number(opts.rerankTop) || 20,
        handle: plan.handle
      }
    );
    activeRanked = { ...activeRanked, topSlice: rr.candidates };
    if (rr.applied) {
      extraMeta.reranked = true;
      extraMeta.rerankModel = rr.model;
    }
  }

  const nextPlan = {
    ...plan,
    ranked: activeRanked,
    elapsedMs: Number((performance.now() - plan.t0).toFixed(2))
  };
  return clRenderLocatePlan(projectRoot, nextPlan, opts, extraMeta);
}
