// v2 Retrieval & Fallback unit tests: BM25 TF/length norm, Two-Zone ranking, seen penalty, rg fallback
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getSeedMeta,
  isRankSourceFile,
  rankCandidatesTwoZone,
  resolveRgBinary,
  scoreSeeds,
  searchWithRgFallback
} from '../src/core/index.mjs';
import { cmdLocate } from '../src/cockpit/cockpit-locate.mjs';

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'zc-v2-ret-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('ZoomCockpit v2 Retrieval (Puzzle 1)', () => {
  it('ranks compact high-TF files above huge files with incidental matches via Okapi BM25', () => {
    const filler = 'export const noise = "unrelated placeholder text";\n'.repeat(180);
    const repo = makeTempRepo({
      'src/focused.ts': '// Token bucket limiter\nexport function throttleBucket(rate) {\n  return throttleBucket.name + rate + " throttleBucket";\n}\n',
      'src/bloated.ts': `${filler}export function note() { return "throttleBucket"; }\n${filler}`
    });
    try {
      const seeds = scoreSeeds(repo, 'throttleBucket rate', { handle: null });
      const focused = seeds.get('src/focused.ts') || 0;
      const bloated = seeds.get('src/bloated.ts') || 0;
      expect(focused).toBeGreaterThan(bloated * 1.5);
      const meta = getSeedMeta(seeds);
      expect(meta.maxRaw).toBeGreaterThan(0);
      expect(meta.termCount).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('protects strong direct BM25 anchors in Top-1 while preserving PPR graph neighbors behind them', () => {
    // High out-degree hub 'hub.ts' collects mass from seed 'direct.ts' and 'helper.ts'
    const graph = {
      files: ['direct.ts', 'hub.ts', 'neighbor.ts', 'other.ts'],
      idx: new Map([['direct.ts', 0], ['hub.ts', 1], ['neighbor.ts', 2], ['other.ts', 3]]),
      out: [
        new Map([[1, 1.0]]),
        new Map([[2, 1.0]]),
        new Map([[1, 1.0]]),
        new Map([[1, 1.0]])
      ]
    };
    const seeds = new Map([['direct.ts', 0.55], ['other.ts', 0.45]]);
    const ranked = rankCandidatesTwoZone(graph, seeds, { alpha: 0.15, k: 4 });
    expect(ranked.topSlice[0].file).toBe('direct.ts');
    expect(ranked.topSlice[0].zone).toBe('direct');
    const files = ranked.topSlice.map((x) => x.file);
    expect(files).toContain('hub.ts');
    expect(files).toContain('neighbor.ts');
    for (let i = 1; i < ranked.topSlice.length; i++) {
      expect(ranked.topSlice[i - 1].score).toBeGreaterThanOrEqual(ranked.topSlice[i].score);
    }
  });

  it('downweights excludeFiles (seen read-mask) and supports includeTests toggle', () => {
    const repo = makeTempRepo({
      'src/a.ts': 'export function ledgerAudit() { return "ledgerAudit"; }\n',
      'src/b.ts': 'export function ledgerAudit() { return "ledgerAudit"; }\n',
      'tests/ledger.test.ts': 'import { ledgerAudit } from "../src/a";\ntest("ledgerAudit", () => ledgerAudit());\n'
    });
    try {
      expect(isRankSourceFile('tests/ledger.test.ts')).toBe(false);
      expect(isRankSourceFile('tests/ledger.test.ts', { includeTests: true })).toBe(true);

      const withoutTests = scoreSeeds(repo, 'ledgerAudit', { handle: null });
      expect(withoutTests.has('tests/ledger.test.ts')).toBe(false);

      const withTests = scoreSeeds(repo, 'ledgerAudit', { handle: null, includeTests: true });
      expect(withTests.has('tests/ledger.test.ts')).toBe(true);

      const masked = scoreSeeds(repo, 'ledgerAudit', { handle: null, excludeFiles: ['src/a.ts'] });
      expect(masked.get('src/b.ts')).toBeGreaterThan(masked.get('src/a.ts') * 4);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('falls back to rg + BM25 when CBM index is unavailable, and reports index_unavailable when rg is disabled', () => {
    const repo = makeTempRepo({
      'src/cache-guard.ts': '// LRU eviction guard\nexport function evictStaleEntries(ttlMs) { return ttlMs; }\n',
      'src/misc.ts': 'export const version = 1;\n'
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    const prevRg = process.env.COCKPIT_RG_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      if (resolveRgBinary()) {
        const directRg = searchWithRgFallback(repo, 'evictStaleEntries ttlMs', { k: 5 });
        expect(directRg).not.toBeNull();
        expect(directRg.topSlice[0].file).toBe('src/cache-guard.ts');

        const compact = cmdLocate(repo, { query: 'evictStaleEntries ttlMs', compact: true, k: 5, budget: 2000 });
        expect(compact.exitCode).toBe(0);
        const body = JSON.parse(compact.stdout);
        expect(body.status).toBe('ok');
        expect(body.mode).toBe('rg_fallback');
        expect(body.results[0].file).toBe('src/cache-guard.ts');

        const emptyRg = cmdLocate(repo, { query: 'qzxvplmmutbnr', compact: true, k: 5, budget: 2000 });
        expect(emptyRg.exitCode).toBe(1);
        expect(JSON.parse(emptyRg.stdout)).toMatchObject({ status: 'no_candidates', mode: 'rg_fallback', results: [] });
      }
      process.env.COCKPIT_RG_BIN = 'disabled';
      const unavail = cmdLocate(repo, { query: 'evictStaleEntries ttlMs', compact: true, k: 5, budget: 2000 });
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
});
