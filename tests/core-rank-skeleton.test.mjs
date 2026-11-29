// 核心图谱排序、三级边置信度、多语言词法掩码与文件骨架单元测试
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  applyBudget,
  buildCallEdgeTrustContext,
  buildFileSkeleton,
  classifyCallEdge,
  formatViewWithBudget,
  isRankSourceFile,
  irInferMultiHopTests,
  kneedleElbowCount,
  maskCommentsAndStrings,
  personalizedPageRank,
  scoreSeeds,
  tokenizeRankQuery
} from '../src/core/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');

describe('ZoomCockpit L1 Core Primitives', () => {
  it('adds terminal test calls without following production calls as import paths', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`
        CREATE TABLE nodes (id INTEGER, project TEXT, file_path TEXT, name TEXT);
        CREATE TABLE edges (project TEXT, source_id INTEGER, target_id INTEGER, type TEXT);
        INSERT INTO nodes VALUES
          (1, 'fixture', 'pkg/_codec.py', 'decode'),
          (2, 'fixture', 'pkg/model.py', 'Response'),
          (3, 'fixture', 'tests/test_codec.py', 'test_decode'),
          (4, 'fixture', 'pkg/unrelated.py', 'Wrapper'),
          (5, 'fixture', 'tests/test_wrapper.py', 'test_wrapper'),
          (6, 'fixture', 'tests/test_import.py', 'test_import');
        INSERT INTO edges VALUES
          ('fixture', 2, 1, 'IMPORTS'),
          ('fixture', 3, 2, 'CALLS'),
          ('fixture', 4, 2, 'CALLS'),
          ('fixture', 5, 4, 'CALLS'),
          ('fixture', 6, 2, 'IMPORTS'),
          ('fixture', 6, 2, 'CALLS');
      `);
      const root = 'ignored-with-provided-handle';
      const handle = { project: 'fixture', db };
      const importOnly = irInferMultiHopTests(root, ['pkg/_codec.py'], { handle });
      expect(importOnly).toEqual([{ file: 'tests/test_import.py', hops: 2, path: ['pkg/_codec.py', 'pkg/model.py', 'tests/test_import.py'] }]);
      const extended = irInferMultiHopTests(root, ['pkg/_codec.py'], { handle, includeTestCalls: true });
      expect(extended).toEqual([
        { file: 'tests/test_codec.py', hops: 2, path: ['pkg/_codec.py', 'pkg/model.py', 'tests/test_codec.py'], testCall: 'Response' },
        ...importOnly
      ]);
    } finally {
      db.close();
    }
  });

  it('keeps compact lexical scores stable across equivalent FTS insertion orders', () => {
    const files = ['src/alpha.ts', 'src/zeta.ts'];
    const fileHeaders = new Map(files.map((file) => [file, '']));
    const rank = (order, stableFtsTies) => {
      const db = new DatabaseSync(':memory:');
      try {
        db.exec('CREATE TABLE nodes (id INTEGER PRIMARY KEY, project TEXT, label TEXT, file_path TEXT); CREATE VIRTUAL TABLE nodes_fts USING fts5(body)');
        for (const file of order) {
          const { lastInsertRowid } = db.prepare('INSERT INTO nodes VALUES (NULL, ?, ?, ?)').run('fixture', 'Function', file);
          db.prepare('INSERT INTO nodes_fts(rowid, body) VALUES (?, ?)').run(lastInsertRowid, 'widget');
        }
        return Object.fromEntries(scoreSeeds(null, 'widget', { handle: { db, project: 'fixture' }, files, fileHeaders, stableFtsTies }));
      } finally {
        db.close();
      }
    };
    const reverse = files.slice().reverse();
    expect(rank(files, false)).not.toEqual(rank(reverse, false));
    expect(rank(files, true)).toEqual(rank(reverse, true));
  });

  it('splits camelCase, snake_case, and CJK 2-grams while filtering stopwords', () => {
    const terms = tokenizeRankQuery('fix handleGatewayRequest 跨模块调用链');
    const words = terms.map((t) => t.term);
    expect(words).toContain('handle');
    expect(words).toContain('gateway');
    expect(words).toContain('request');
    expect(words).toContain('跨模块调用链');
    expect(words).toContain('跨模');
    expect(words).not.toContain('fix');
  });

  it('recognizes polyglot production files and excludes test/fixture files', () => {
    expect(isRankSourceFile('services/gateway/http-router.ts')).toBe(true);
    expect(isRankSourceFile('workers/billing/settlement_consumer.py')).toBe(true);
    expect(isRankSourceFile('engine/inventory/cas_ledger.go')).toBe(true);
    expect(isRankSourceFile('tests/core.test.mjs')).toBe(false);
    expect(isRankSourceFile('workers/billing/test_settlement.py')).toBe(false);
    expect(isRankSourceFile('engine/inventory/cas_ledger_test.go')).toBe(false);
    expect(isRankSourceFile('bench/fixtures/polyglot-shop/services/gateway/http-router.ts')).toBe(false);
  });

  it('computes parameter-free Kneedle elbow and returns 0 on uniform weights', () => {
    expect(kneedleElbowCount([5, 5, 5, 5])).toBe(0);
    const knee = kneedleElbowCount([42, 38, 4, 3, 2, 1, 1, 1]);
    expect(knee).toBe(2);
  });

  it('classifies call edges into proven, same-contract (package group), and inferred', () => {
    const ctx = buildCallEdgeTrustContext(REPO_ROOT, {
      directImports: {
        'src/app/router.mjs': ['src/core/index.mjs']
      },
      barrels: {
        'src/core/index.mjs': { 'src/core/cbm-rank.mjs': ['loadRankGraph'] }
      }
    });
    expect(classifyCallEdge('src/app/router.mjs', 'src/core/cbm-rank.mjs', 'loadRankGraph', ctx)).toBe('proven');
    expect(classifyCallEdge('src/core/a.mjs', 'src/core/b.mjs', 'helper', ctx)).toBe('same-contract');
    expect(classifyCallEdge('src/app/router.mjs', 'src/unrelated/other.mjs', 'parse', ctx)).toBe('inferred');
  });

  it('converges Personalized PageRank and conserves probability mass', () => {
    const graph = {
      files: ['a.ts', 'b.ts', 'c.ts'],
      idx: new Map([['a.ts', 0], ['b.ts', 1], ['c.ts', 2]]),
      out: [new Map([[1, 1.0]]), new Map([[2, 1.0]]), new Map()]
    };
    const scores = personalizedPageRank(graph, { 'a.ts': 1.0 }, { alpha: 0.5 });
    const sum = scores[0] + scores[1] + scores[2];
    expect(sum).toBeCloseTo(1.0, 4);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(scores[1]).toBeGreaterThan(scores[2]);
    expect(scores[2]).toBeGreaterThan(0);
  });

  it('masks nested template literals and regexes without shifting line numbers', () => {
    const src = 'const tpl = `hello ${`inner // not comment`} world`;\nexport function realFn() { return /export function fake()/; }\n';
    const masked = maskCommentsAndStrings(src, '.mjs');
    expect(masked.split('\n').length).toBe(src.split('\n').length);
    expect(masked).toContain('export function realFn()');
    expect(masked).not.toContain('fake');
  });

  it('builds compact skeletons for JS/TS, Python docstrings, and Go imports using custom symbols', () => {
    const pySkel = buildFileSkeleton(POLYGLOT_ROOT, 'workers/billing/settlement_consumer.py', {
      symbols: [{ name: 'process_settlement_webhook', label: 'Function', startLine: 8, endLine: 26, isExported: true }]
    });
    expect(pySkel).not.toBeNull();
    expect(pySkel.text).toContain('# Payment settlement consumer');
    expect(pySkel.text).toContain('imports: .psp_signature, .double_entry_book');
    expect(pySkel.text).toContain('def process_settlement_webhook');

    const goSkel = buildFileSkeleton(POLYGLOT_ROOT, 'engine/inventory/lease_reaper.go', {
      symbols: [{ name: 'GrantEphemeralLease', label: 'Function', startLine: 16, endLine: 20, isExported: true }]
    });
    expect(goSkel).not.toBeNull();
    expect(goSkel.text).toContain('imports: fmt');
    expect(goSkel.text).toContain('func GrantEphemeralLease');
  });

  it('enforces strict token budget with explicit omitted-section footer', () => {
    const raw = ['# Title', '## 1. Alpha', 'line a\n'.repeat(40), '## 2. Beta', 'line b\n'.repeat(40)].join('\n');
    const clipped = applyBudget(raw, 60, 'zoom-cockpit brief');
    expect(clipped).toContain('已省略：');
    const withFooter = formatViewWithBudget(raw, { budget: 90, expandHint: 'zoom-cockpit brief' });
    expect(withFooter).toContain('— 本视图约');
  });
});
