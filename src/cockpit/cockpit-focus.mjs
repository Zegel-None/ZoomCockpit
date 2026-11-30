// Task focus map renderer (Aider RepoMap Personalized PageRank focus subgraph + unweighted RRF(60) + Kneedle hubs)
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildFileSkeleton,
  buildLightweightRankGraph,
  collectRankCandidateFiles,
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

function buildFocusCandidates(root, rawFocus, handle, k = 10) {
  const fileSeeds = parseFocusFileSeeds(root, rawFocus);
  const mode = fileSeeds.length > 0 ? 'files' : 'query';
  const graph = loadRankGraph(root, { handle }) || buildLightweightRankGraph(root, collectRankCandidateFiles(root, null));

  if (mode === 'files') {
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
        mode,
        engine: handle ? 'cbm_ppr' : 'repomap_lite_ppr',
        files: list.slice(0, k).map((item) => {
          const exp = explainRank(graph, seeds, item.file);
          const rel = exp.isSeed
            ? 'focus-seed'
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
      mode,
      engine: 'direct_files',
      files: fileSeeds.slice(0, k).map((file) => ({
        file,
        score: Number((1 / fileSeeds.length).toFixed(6)),
        relation: 'focus-seed',
        symbols: summarizeFileSymbols(root, file, '', null)
      }))
    };
  }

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
    '',
    `## 1. 任务焦点邻域（Focus: \`${focusInput}\`）`
  ];
  if (focus.files.length === 0) {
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
  lines.push('', `> 下钻骨架：\`${cli} zoom <文件> --skeleton\` | 查影响面：\`${cli} impact <文件>\``);

  const effectiveBudget = budgetValue ?? 3000;
  const view = finalizeCliTextView(lines.join('\n'), effectiveBudget, `${cli} brief --focus "${focusInput}"`);
  if (!view.ok) return { exitCode: view.exitCode, stderr: view.stderr };
  return { exitCode: 0, stdout: view.stdout };
}
