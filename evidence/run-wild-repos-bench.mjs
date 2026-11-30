#!/usr/bin/env node
// 论文外部无偏评测脚手架：一键在多个外部野生开源仓库上运行 ZoomCockpit 四基线导航评测与骨架压缩评测
// 用法示例：
//   1) 评测已克隆的本地外部仓库：
//      node 04-待补外部实验脚手架/run-wild-repos-bench.mjs --repos D:\repos\fastapi,D:\repos\gin --k 10
//   2) 自动浅克隆 GitHub 外部仓库并评测（克隆至 .wild-repos/ 隔离缓存目录）：
//      node 04-待补外部实验脚手架/run-wild-repos-bench.mjs --clone tiangolo/typer,gin-gonic/gin,colinhacks/zod --k 10
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBenchmarkSuite } from '../../ZoomCockpit/bench/nav-eval.mjs';
import { evaluateSkeletonCorpus } from '../../ZoomCockpit/bench/skeleton-eval.mjs';
import { closeAllCbmHandles, resolveCbmBinary } from '../../ZoomCockpit/src/index.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const CACHE_REPOS_DIR = join(SCRIPT_DIR, '.wild-repos');
const RESULTS_DIR = join(SCRIPT_DIR, 'results');
const FALLBACK_CBM = resolve(SCRIPT_DIR, '..', '..', 'DoneGate', 'donegate-v4', 'workflows', '.deps', '_shared', '.bin', 'codebase-memory-mcp.exe');

if (!process.env.COCKPIT_CBM_BIN && resolveCbmBinary(SCRIPT_DIR) === null && existsSync(FALLBACK_CBM)) {
  process.env.COCKPIT_CBM_BIN = FALLBACK_CBM;
}

function parseCli(argv) {
  const opts = { repos: [], clones: [], k: 10, maxCommits: 400 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repos' && argv[i + 1]) {
      opts.repos.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (a === '--clone' && argv[i + 1]) {
      opts.clones.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (a === '--k' && argv[i + 1]) {
      opts.k = Math.max(1, Number(argv[++i]) || 10);
    }
  }
  return opts;
}

function ensureClonedRepo(slugOrUrl) {
  mkdirSync(CACHE_REPOS_DIR, { recursive: true });
  const url = slugOrUrl.includes('://') ? slugOrUrl : `https://github.com/${slugOrUrl}.git`;
  const folderName = basename(slugOrUrl.replace(/\.git$/, '')).replace(/[^A-Za-z0-9._-]/g, '_');
  const dest = join(CACHE_REPOS_DIR, folderName);
  if (!existsSync(join(dest, '.git'))) {
    process.stdout.write(`[clone] Cloning ${url} -> ${dest} ...\n`);
    const r = spawnSync('git', ['clone', '--no-single-branch', '--depth', '300', url, dest], { encoding: 'utf8', stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`Failed to clone ${url}`);
  }
  return dest;
}

function formatSummaryMarkdown(entries, k) {
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const lines = [
    `# External Wild Repositories Benchmark Summary (k = ${k})`,
    '',
    `> Generated at: ${new Date().toISOString()}`,
    '',
    '## 1. Navigation Accuracy & Context Token Cost (`git` commit history split)',
    '',
    '| Repository | Files | Queries | Method | R@1 | R@3 | R@5 | R@10 | MRR | Avg Tokens | Avg ms |',
    '|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|'
  ];
  for (const ent of entries) {
    const nav = ent.navigation;
    const sp = nav.splits.includes('all') ? 'all' : 'git';
    for (const mName of ['grep-raw', 'grep-bm25', 'cbm-fts', 'zoom-locate']) {
      const m = nav.results[mName]?.[sp];
      if (!m) continue;
      lines.push(`| \`${ent.name}\` | ${nav.corpusFiles} | ${m.count} | \`${mName}\` | ${pct(m.recallAt1)} | ${pct(m.recallAt3)} | ${pct(m.recallAt5)} | ${pct(m.recallAt10)} | ${m.mrr.toFixed(3)} | ${m.avgTokens.toFixed(1)} | ${m.avgMs.toFixed(2)} |`);
    }
  }
  lines.push(
    '',
    '## 2. Zoom-2 Skeleton Token Compression & Exported Signature Retention',
    '',
    '| Repository | Files | Full-File Tokens | Skeleton Tokens | Token Reduction | Exported Symbol Retention |',
    '|---|---:|---:|---:|---:|---:|'
  );
  for (const ent of entries) {
    const sk = ent.skeleton;
    lines.push(`| \`${ent.name}\` | ${sk.filesEvaluated} | ${sk.totalRawTokens.toLocaleString()} | ${sk.totalSkeletonTokens.toLocaleString()} | **-${sk.tokenReductionPct}%** | **${sk.exportedSymbolRetentionPct}%** (${sk.exportedSymbolsChecked}) |`);
  }
  return lines.join('\n');
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  const targets = [
    ...opts.repos.map((p) => resolve(p)),
    ...opts.clones.map((c) => ensureClonedRepo(c))
  ];
  if (targets.length === 0) {
    process.stdout.write([
      '用法：',
      '  node 04-待补外部实验脚手架/run-wild-repos-bench.mjs --repos <path1,path2> [--k 10]',
      '  node 04-待补外部实验脚手架/run-wild-repos-bench.mjs --clone <owner/repo1,owner/repo2> [--k 10]'
    ].join('\n') + '\n');
    process.exit(0);
  }

  const entries = [];
  for (const repoDir of targets) {
    const name = basename(repoDir);
    process.stdout.write(`[bench] Evaluating ${name} (${repoDir}) ...\n`);
    const navigation = runBenchmarkSuite({ suite: 'repo', repoRoot: repoDir, k: opts.k });
    if (navigation.error) {
      process.stderr.write(`  ! Skipped ${name}: ${navigation.message}\n`);
      continue;
    }
    const skeleton = evaluateSkeletonCorpus(repoDir, name);
    entries.push({ name, path: repoDir, navigation, skeleton });
  }
  closeAllCbmHandles();

  mkdirSync(RESULTS_DIR, { recursive: true });
  const md = formatSummaryMarkdown(entries, opts.k);
  writeFileSync(join(RESULTS_DIR, 'wild-bench-report.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), k: opts.k, entries }, null, 2)}\n`, 'utf8');
  writeFileSync(join(RESULTS_DIR, 'wild-bench-report.md'), `${md}\n`, 'utf8');
  process.stdout.write(`\n${md}\n\nSaved to ${RESULTS_DIR}\\wild-bench-report.{md,json}\n`);
}

main();
