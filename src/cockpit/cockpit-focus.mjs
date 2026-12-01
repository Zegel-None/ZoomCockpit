// Task focus map renderer (Aider RepoMap Personalized PageRank focus subgraph + unweighted RRF(60) + Kneedle hubs)
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  analyzeImpactRadar,
  buildFileSkeleton,
  buildLightweightRankGraph,
  collectRankCandidateFiles,
  detectGitDirtyFiles,
  explainRank,
  getSeedMeta,
  loadRankGraph,
  openCbmGraphHandle,
  personalizedPageRank,
  rankCandidatesRrf,
  rankFileSymbols,
  scoreSeeds,
  scoreSymbolSeeds,
  searchWithRgFallback
} from '../core/index.mjs';
import { finalizeCliTextView } from './cockpit-budget.mjs';

function parseFocusFileSeeds(root, rawFocus) {
  const parts = String(rawFocus || '')
    .split(',')
    .map((s) => s.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter(Boolean);
  const existing = [];
  for (const rel of parts) {
    const abs = join(root, rel);
    try {
      if (existsSync(abs) && statSync(abs).isFile()) existing.push(rel);
    } catch { /* ignore */ }
  }
  return existing;
}

function summarizeFileSymbols(root, file, query, handle, functionsByFile = null, pprSymbolsByFile = null) {
  const rankedSyms = rankFileSymbols(root, file, query, {
    handle,
    functionsByFile,
    pprSymbolsByFile,
    limit: 4
  });
  if (rankedSyms.length > 0) {
    return rankedSyms.map((s) => {
      const span = s.startLine > 0 ? `[L${s.startLine}${s.endLine > s.startLine ? `-${s.endLine}` : ''}]` : '';
      return `\`${s.name}\`${span}`;
    });
  }
  const skel = buildFileSkeleton(root, file, { maxLines: 6 });
  if (!skel?.text) return [];
  return skel.text
    .split(/\r?\n/)
    .filter((line) => /^\[L\d+/.test(line.trim()))
    .slice(0, 3)
    .map((line) => line.trim().slice(0, 72));
}

function buildFileSeedsFocus(root, fileSeeds, handle, k, modeName = 'files') {
  const graph = loadRankGraph(root, { handle }) || buildLightweightRankGraph(root, collectRankCandidateFiles(root, null));
  const w = 1 / fileSeeds.length;
  const seeds = new Map(fileSeeds.map((f) => [f, w]));
  if (graph && graph.files?.length > 0) {
    const vec = personalizedPageRank(graph, seeds, { alpha: 0.15 });
    const seedSet = new Set(fileSeeds);
    const list = [];
    for (let i = 0; i < graph.files.length; i++) {
      if (vec[i] > 0) list.push({ file: graph.files[i], score: vec[i], isSeed: seedSet.has(graph.files[i]) });
    }
    list.sort((a, b) => Number(b.isSeed) - Number(a.isSeed) || b.score - a.score || a.file.localeCompare(b.file));
    return {
      mode: modeName,
      engine: handle ? 'cbm_ppr' : 'repomap_lite_ppr',
      files: list.slice(0, k).map((item) => {
        const exp = explainRank(graph, seeds, item.file);
        const rel = exp.isSeed
          ? (modeName === 'auto_git_diff' ? 'dirty-working-set' : 'focus-seed')
          : (exp.via[0] ? `via ${exp.via[0].from} (${exp.via[0].type})` : 'graph-neighbor');
        return {
          file: item.file,
          score: Number(item.score.toFixed(6)),
          relation: rel,
          symbols: summarizeFileSymbols(root, item.file, '', handle)
        };
      })
    };
  }
  return {
    mode: modeName,
    engine: 'direct_files',
    files: fileSeeds.slice(0, k).map((file) => ({
      file,
      score: Number((1 / fileSeeds.length).toFixed(6)),
      relation: modeName === 'auto_git_diff' ? 'dirty-working-set' : 'focus-seed',
      symbols: summarizeFileSymbols(root, file, '', null)
    }))
  };
}

function buildFocusCandidates(root, rawFocus, handle, k = 10) {
  if (String(rawFocus || '').trim().toLowerCase() === 'auto') {
    const dirtyFiles = detectGitDirtyFiles(root);
    if (dirtyFiles.length === 0) {
      return { mode: 'auto_clean', engine: 'git_status', dirtyFiles: [], files: [], recovery: null };
    }
    const base = buildFileSeedsFocus(root, dirtyFiles.slice(0, 12), handle, k, 'auto_git_diff');
    const impact = analyzeImpactRadar(root, dirtyFiles.slice(0, 12), { handle, diff: true, includeTestCalls: false });
    const suggestedCommands = impact.exitCode === 0
      ? [
          impact.suggestedVitestCommand,
          impact.suggestedPytestCommand,
          impact.suggestedGoTestCommand,
          impact.suggestedCargoTestCommand,
          ...(impact.suggestedFixtureCommands || [])
        ].filter(Boolean)
      : [];
    return {
      ...base,
      dirtyFiles,
      recovery: {
        dirtyCount: dirtyFiles.length,
        affectedProdCount: impact.affectedProdFiles?.length || 0,
        affectedTestCount: new Set([
          ...(impact.affectedTests || []),
          ...(impact.transitiveTests || []),
          ...(impact.multiHopTests || [])
        ].map((t) => t.file)).size,
        residualWarningCount: impact.residualWarnings?.length || 0,
        hubRiskLevel: impact.hubRisk?.level || 'normal',
        suggestedCommands
      }
    };
  }

  const fileSeeds = parseFocusFileSeeds(root, rawFocus);
  if (fileSeeds.length > 0) {
    return buildFileSeedsFocus(root, fileSeeds, handle, k, 'files');
  }

  const mode = 'query';
  const graph = loadRankGraph(root, { handle }) || buildLightweightRankGraph(root, collectRankCandidateFiles(root, null));
  const seeds = scoreSeeds(root, rawFocus, { handle, stableFtsTies: true });
  const seedMeta = getSeedMeta(seeds);
  if (graph && graph.files?.length > 0 && seeds.size > 0) {
    const symRes = handle ? scoreSymbolSeeds(handle, rawFocus, graph.files, { stableFtsTies: true }) : { ranked: [] };
    const ranked = rankCandidatesRrf(graph, {
      seeds,
      symbolRanked: symRes.ranked,
      alpha: 0.15,
      k
    });
    return {
      mode,
      engine: handle ? 'cbm_rrf' : 'repomap_lite_rrf',
      files: ranked.topSlice.map((item) => {
        const exp = explainRank(graph, seeds, item.file);
        const rel = exp.isSeed
          ? `terms: ${exp.seedTerms.slice(0, 3).join(', ') || 'matched'}`
          : (exp.via[0] ? `via ${exp.via[0].from} (${exp.via[0].type})` : 'graph-neighbor');
        return {
          file: item.file,
          score: Number(item.score.toFixed(6)),
          relation: rel,
          symbols: summarizeFileSymbols(
            root,
            item.file,
            rawFocus,
            handle,
            seedMeta?.functionsByFile || null,
            ranked.pprSymbolsByFile || null
          )
        };
      })
    };
  }

  const rg = searchWithRgFallback(root, rawFocus, { k });
  const rgMeta = rg?.seeds ? getSeedMeta(rg.seeds) : null;
  return {
    mode,
    engine: rg ? 'rg_fallback' : 'unavailable',
    files: (rg?.topSlice || []).map((item) => ({
      file: item.file,
      score: Number(item.score.toFixed(6)),
      relation: 'fts5-bm25',
      symbols: summarizeFileSymbols(root, item.file, rawFocus, null, rgMeta?.functionsByFile || null, null)
    }))
  };
}

export function renderFocusBrief(idx, cbm, opts = {}, budgetValue = null) {
  const focusInput = String(opts.focus || '').trim();
  const handle = openCbmGraphHandle(idx.root);
  const focus = buildFocusCandidates(idx.root, focusInput, handle, 10);
  if (opts.json) {
    const payload = {
      head: idx.gitHead,
      project: idx.atlas.project.name,
      moduleCount: idx.atlas.project.moduleCount,
      focus: { input: focusInput, ...focus },
      cbmGraph: cbm
    };
    return { exitCode: 0, stdout: JSON.stringify(payload, null, 2), summary: payload };
  }

  const cli = idx.cliPrefix;
  const lines = [
    `# ${idx.atlas.project.name} · 任务焦点地图（Zoom-0 Focus Brief）`,
    `> HEAD：\`${idx.gitHead}\` | 模块 \`${idx.atlas.project.moduleCount}\` 个 | 焦点引擎：\`${focus.engine}\`（mode=\`${focus.mode}\`）`,
    ''
  ];

  if (focus.mode === 'auto_git_diff' && focus.recovery) {
    const rec = focus.recovery;
    lines.push(
      '## 0. 压缩续接状态恢复（Active Working Set · Git Diff）',
      `- 未提交变更文件（${rec.dirtyCount} 个）：${focus.dirtyFiles.slice(0, 8).map((f) => `\`${f}\``).join(' · ')}`,
      `- 未验证影响面：生产波及 ${rec.affectedProdCount} | 精准单测 ${rec.affectedTestCount} | 残留预警 ${rec.residualWarningCount}${rec.hubRiskLevel === 'high' ? ' | **[hub:escalate-tests]**' : ''}`,
      `- 建议立即审计：\`${cli} impact --diff\`${rec.suggestedCommands.length ? ` | 优先跑测：\`${rec.suggestedCommands.join(' && ')}\`` : ''}`,
      ''
    );
  }

  lines.push(`## 1. 任务焦点邻域（Focus: \`${focusInput}\`）`);
  if (focus.mode === 'auto_clean') {
    lines.push('- 工作区干净（无未提交 git 变更）。可传入关键词或文件路径（如 `--focus "auth,src/auth.ts"`）或直接执行全局 `brief`。');
  } else if (focus.files.length === 0) {
    lines.push('- 未命中焦点候选，请尝试更换关键词或先执行全局 `brief` 查看顶层目录组。');
  } else {
    for (const item of focus.files) {
      const symText = item.symbols.length ? ` | 符号：${item.symbols.join(' · ')}` : '';
      lines.push(`- \`${item.file}\` (${item.relation})${symText}`);
    }
  }

  const hubLines = [];
  for (const sn of idx.domains || []) {
    const h = idx.hubs?.hubsByDomain?.[sn.step];
    if (!h || h.totalExported <= 0) continue;
    const picks = [...(h.selectedCross || []), ...(h.selectedIntra || [])].slice(0, 3).map((s) => `\`${s.signature}\``);
    if (picks.length > 0) hubLines.push(`- **[${sn.step}] ${sn.title}**：${picks.join(' · ')}`);
  }
  if (hubLines.length > 0) {
    lines.push('', '## 2. 全局承重枢纽速览（Kneedle Hubs）', ...hubLines);
  }
  lines.push('', `> 下钻骨架：\`${cli} zoom <文件> --skeleton\` | 查影响面：\`${cli} impact --diff\` 或 \`${cli} impact <文件>\``);

  const effectiveBudget = budgetValue ?? 3000;
  const view = finalizeCliTextView(lines.join('\n'), effectiveBudget, `${cli} brief --focus "${focusInput}"`);
  if (!view.ok) return { exitCode: view.exitCode, stderr: view.stderr };
  return { exitCode: 0, stdout: view.stdout };
}
