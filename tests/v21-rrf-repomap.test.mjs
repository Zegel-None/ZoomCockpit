// v2.1 Default Mode unit tests: pure-Node no-rg fallback, dual-token BM25, query signals, 3-way RRF hub cap, source<->test edges, 20s CBM timeout
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildLightweightRankGraph,
  buildSourceTestEdges,
  cmdLocate,
  extractQuerySignals,
  rankCandidatesRrf,
  resolveLocateCbmTimeoutMs,
  scoreBodyBm25,
  searchWithRgFallback
} from '../src/index.mjs';

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'zc-v21-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('ZoomCockpit v2.1 Default Mode (BM25 + 3-Way RRF + RepoMap-Lite)', () => {
  it('falls back to pure-Node directory walk when rg binary is missing, while honoring COCKPIT_RG_BIN=disabled', () => {
    const repo = makeTempRepo({
      'src/token_bucket.ts': 'export function refillTokenBucket(cap: number) { return cap; }\n',
      'src/unrelated.ts': 'export const version = 2;\n'
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    const prevRg = process.env.COCKPIT_RG_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      process.env.COCKPIT_RG_BIN = join(repo, 'missing-rg.exe');

      const fb = searchWithRgFallback(repo, 'refillTokenBucket', { k: 5 });
      expect(fb).not.toBeNull();
      expect(fb.engine).toBe('node_walk');
      expect(fb.topSlice[0].file).toBe('src/token_bucket.ts');

      const loc = cmdLocate(repo, { query: 'refillTokenBucket', compact: true, k: 5, budget: 2000 });
      expect(loc.exitCode).toBe(0);
      const parsed = JSON.parse(loc.stdout);
      expect(parsed.status).toBe('ok');
      expect(parsed.mode).toBe('rg_fallback');
      expect(parsed.results[0].file).toBe('src/token_bucket.ts');

      process.env.COCKPIT_RG_BIN = 'disabled';
      const unavail = cmdLocate(repo, { query: 'refillTokenBucket', compact: true, k: 5, budget: 2000 });
      expect(unavail.exitCode).toBe(3);
      expect(JSON.parse(unavail.stdout).status).toBe('index_unavailable');
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      if (prevRg === undefined) delete process.env.COCKPIT_RG_BIN;
      else process.env.COCKPIT_RG_BIN = prevRg;
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('uses dual-token exact tokenization without substring false positives (rate != generate)', () => {
    const repo = makeTempRepo({
      'src/limiter.py': 'def check_rate_limit(rate):\n    return rate * 2\n',
      'src/noise.py': 'def generate_separate_operator_decorator():\n    return "iterate generate separate operator"\n'.repeat(20)
    });
    try {
      const bm25 = scoreBodyBm25(repo, 'check_rate_limit rate', ['src/limiter.py', 'src/noise.py']);
      expect(bm25.ranked[0].file).toBe('src/limiter.py');
      expect(bm25.scores.has('src/noise.py')).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('extracts stack traces and explicit paths, auto-inferring trace intent and ranking mentioned file #1', () => {
    const repo = makeTempRepo({
      'pkg/payments/reconcile_ledger.py': 'def apply_delta(x):\n    return x + 1\n',
      'pkg/payments/summary.py': 'def apply_delta(x):\n    return x + 2\n'
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      const query = 'Traceback (most recent call last):\n  File "pkg/payments/reconcile_ledger.py", line 2, in apply_delta\nValueError: negative delta';
      const signals = extractQuerySignals(query);
      expect(signals.hasStackTrace).toBe(true);
      expect(signals.stackFiles).toContain('pkg/payments/reconcile_ledger.py');

      const res = cmdLocate(repo, { query, compact: true, k: 5, budget: 2000 });
      expect(res.exitCode).toBe(0);
      const parsed = JSON.parse(res.stdout);
      expect(parsed.results[0].file).toBe('pkg/payments/reconcile_ledger.py');
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('caps pure-graph hub candidates in 3-way RRF so zero-lexical hubs cannot bury lexical winners', () => {
    const files = ['lex1.ts', 'lex2.ts', 'lex3.ts', 'lex4.ts', 'hub1.ts', 'hub2.ts', 'hub3.ts', 'hub4.ts'];
    const idx = new Map(files.map((f, i) => [f, i]));
    const out = files.map(() => new Map());
    // Every lexical file strongly points to hub1..hub4
    for (let u = 0; u < 4; u++) {
      out[u].set(4, 0.25);
      out[u].set(5, 0.25);
      out[u].set(6, 0.25);
      out[u].set(7, 0.25);
    }
    const graph = { files, idx, out };
    const lexicalRanked = [
      { file: 'lex1.ts', score: 0.45, rawScore: 18 },
      { file: 'lex2.ts', score: 0.25, rawScore: 10 },
      { file: 'lex3.ts', score: 0.18, rawScore: 7 },
      { file: 'lex4.ts', score: 0.12, rawScore: 5 }
    ];
    const ranked = rankCandidatesRrf(graph, { lexicalRanked, k: 6, maxPureGraph: 2 });
    expect(ranked.topSlice[0].file).toBe('lex1.ts');
    const pureGraphCount = ranked.topSlice.filter((x) => x.zone === 'graph').length;
    expect(pureGraphCount).toBeLessThanOrEqual(2);
    expect(ranked.topSlice.slice(0, 4).map((x) => x.file)).toEqual(['lex1.ts', 'lex2.ts', 'lex3.ts', 'lex4.ts']);
  });

  it('links source files to matching test files via bidirectional SOURCE_TEST edges in repomap-lite', () => {
    const repo = makeTempRepo({
      'src/billing/invoice_engine.ts': 'export function settleInvoiceBatch(id: string) { return id; }\n',
      'tests/billing/invoice_engine.test.ts': 'import { describe, it } from "vitest";\ndescribe("billing", () => { it("works", () => {}); });\n',
      'src/other/unrelated.ts': 'export const ok = true;\n'
    });
    try {
      const files = ['src/billing/invoice_engine.ts', 'tests/billing/invoice_engine.test.ts', 'src/other/unrelated.ts'];
      const edges = buildSourceTestEdges(files);
      expect(edges.length).toBeGreaterThanOrEqual(1);
      const graph = buildLightweightRankGraph(repo, files, { includeTests: true });
      const bm25 = scoreBodyBm25(repo, 'settleInvoiceBatch', files);
      const ranked = rankCandidatesRrf(graph, { lexicalRanked: bm25.ranked, intent: 'test', k: 3 });
      const rankedFiles = ranked.topSlice.map((x) => x.file);
      expect(rankedFiles).toContain('src/billing/invoice_engine.ts');
      expect(rankedFiles).toContain('tests/billing/invoice_engine.test.ts');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('resolves COCKPIT_CBM_TIMEOUT_MS with 20s default and infinity override', () => {
    const prev = process.env.COCKPIT_CBM_TIMEOUT_MS;
    try {
      delete process.env.COCKPIT_CBM_TIMEOUT_MS;
      expect(resolveLocateCbmTimeoutMs()).toBe(20000);
      process.env.COCKPIT_CBM_TIMEOUT_MS = '7500';
      expect(resolveLocateCbmTimeoutMs()).toBe(7500);
      process.env.COCKPIT_CBM_TIMEOUT_MS = 'infinity';
      expect(resolveLocateCbmTimeoutMs()).toBe(Infinity);
    } finally {
      if (prev === undefined) delete process.env.COCKPIT_CBM_TIMEOUT_MS;
      else process.env.COCKPIT_CBM_TIMEOUT_MS = prev;
    }
  });
});
