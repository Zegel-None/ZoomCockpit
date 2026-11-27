// 公开评测套件可复现性与零词法重叠审计测试
import { afterAll, describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBenchmarkSuite } from '../bench/nav-eval.mjs';
import { evaluateSkeletonCorpus } from '../bench/skeleton-eval.mjs';
import { closeAllCbmHandles, resolveCbmBinary } from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FALLBACK_CBM = resolve(REPO_ROOT, '..', 'DoneGate', 'donegate-v4', 'workflows', '.deps', '_shared', '.bin', 'codebase-memory-mcp.exe');
if (!process.env.COCKPIT_CBM_BIN && resolveCbmBinary(REPO_ROOT) === null) {
  process.env.COCKPIT_CBM_BIN = FALLBACK_CBM;
}

afterAll(() => {
  closeAllCbmHandles();
});

describe('ZoomCockpit Reproducible Benchmark Suite', () => {
  it.skipIf(!resolveCbmBinary(REPO_ROOT))('verifies zero lexical overlap on hidden split and outperforms lexical/FTS baselines', () => {
    const rep = runBenchmarkSuite({ suite: 'polyglot', k: 5 });
    expect(rep.error).toBeUndefined();
    expect(rep.hiddenOverlapAudit.strictZeroOverlap).toBe(rep.hiddenOverlapAudit.total);
    expect(rep.results['zoom-locate'].hidden.recallAt5).toBeGreaterThan(rep.results['grep-raw'].hidden.recallAt5 + 0.5);
    expect(rep.results['zoom-locate'].hidden.recallAt5).toBeGreaterThan(rep.results['grep-bm25'].hidden.recallAt5 + 0.4);
    expect(rep.results['zoom-locate'].hidden.recallAt5).toBeGreaterThan(rep.results['cbm-fts'].hidden.recallAt5 + 0.5);
  });

  it.skipIf(!resolveCbmBinary(REPO_ROOT))('retains 100% of exported symbols while compressing full files by >60%', () => {
    const sk = evaluateSkeletonCorpus(REPO_ROOT, 'ZoomCockpit');
    expect(sk.tokenReductionPct).toBeGreaterThan(60);
    expect(sk.exportedSymbolRetentionPct).toBe(100);
  });
});
