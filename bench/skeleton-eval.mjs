#!/usr/bin/env node
// ZoomCockpit Zoom-2 文件骨架压缩比与导出签名保真率基准（对比全文 cat/read_file vs buildFileSkeleton）
import { readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFileSkeleton, CK_SKIP_DIRS, closeAllCbmHandles, computeQuickRepoFingerprint,
  estimateTokens, isRankSourceFile, openCbmGraphHandle, queryCbmFileExports
} from '../src/core/index.mjs';
import { walk } from '../src/shared/fs-walk.mjs';

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(BENCH_DIR, '..');

export function evaluateSkeletonCorpus(rootDir, label) {
  const absRoot = resolve(rootDir);
  const handle = openCbmGraphHandle(absRoot);
  if (!handle) throw new Error(`CBM index unavailable for skeleton corpus: ${absRoot}`);
  const files = walk(absRoot, { skipDirs: CK_SKIP_DIRS }).files
    .map((abs) => ({ abs, rel: relative(absRoot, abs).split(sep).join('/') }))
    .filter((f) => isRankSourceFile(f.rel))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  let totalRawTok = 0;
  let totalSkelTok = 0;
  let totalExports = 0;
  let retainedExports = 0;
  const byExt = new Map();

  for (const f of files) {
    const sk = buildFileSkeleton(absRoot, f.rel, { handle });
    if (!sk) continue;
    const raw = readFileSync(f.abs, 'utf8');
    const rawTok = estimateTokens(raw);
    totalRawTok += rawTok;
    totalSkelTok += sk.skeletonTokens;

    const exps = queryCbmFileExports(absRoot, f.rel, { handle });
    totalExports += exps.length;
    for (const ex of exps) {
      if (sk.text.includes(ex.name)) retainedExports++;
    }

    const ext = extname(f.rel).toLowerCase();
    const rec = byExt.get(ext) || { files: 0, rawTok: 0, skelTok: 0 };
    rec.files += 1;
    rec.rawTok += rawTok;
    rec.skelTok += sk.skeletonTokens;
    byExt.set(ext, rec);
  }
  if (computeQuickRepoFingerprint(handle.root) !== handle.fp) {
    throw new Error(`Workspace changed during skeleton evaluation: ${absRoot}`);
  }

  const savingsPct = totalRawTok > 0 ? Number(((1 - totalSkelTok / totalRawTok) * 100).toFixed(1)) : 0;
  const exportRetentionPct = totalExports > 0 ? Number(((retainedExports / totalExports) * 100).toFixed(1)) : 100;
  return {
    label,
    filesEvaluated: files.length,
    totalRawTokens: totalRawTok,
    totalSkeletonTokens: totalSkelTok,
    tokenReductionPct: savingsPct,
    exportedSymbolsChecked: totalExports,
    exportedSymbolRetentionPct: exportRetentionPct,
    byExtension: Object.fromEntries([...byExt.entries()].map(([ext, r]) => [
      ext,
      {
        files: r.files,
        rawTokens: r.rawTok,
        skeletonTokens: r.skelTok,
        reductionPct: r.rawTok > 0 ? Number(((1 - r.skelTok / r.rawTok) * 100).toFixed(1)) : 0
      }
    ]))
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const selfRes = evaluateSkeletonCorpus(REPO_ROOT, 'ZoomCockpit Engine (ESM .mjs)');
  const polyRes = evaluateSkeletonCorpus(join(BENCH_DIR, 'fixtures', 'polyglot-shop'), 'Polyglot Microservice (.ts / .py / .go)');
  closeAllCbmHandles();

  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ corpora: [selfRes, polyRes] }, null, 2)}\n`);
    process.exit(0);
  }

  const lines = [
    '# ZoomCockpit Skeleton Compression vs. Full-File Read Benchmark',
    '',
    '| Corpus | Files | Full-File Tokens (`read_file`) | Skeleton Tokens (`zoom --skeleton`) | Token Savings | Exported Symbol Retention |',
    '|---|---:|---:|---:|---:|---:|'
  ];
  for (const c of [selfRes, polyRes]) {
    lines.push(`| ${c.label} | ${c.filesEvaluated} | ${c.totalRawTokens.toLocaleString()} | ${c.totalSkeletonTokens.toLocaleString()} | **-${c.tokenReductionPct}%** | **${c.exportedSymbolRetentionPct}%** (${c.exportedSymbolsChecked}/${c.exportedSymbolsChecked}) |`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}
