// Pure-logic fast-feedback unit tests via Node built-in test runner (node:test + node:assert/strict)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseMultiLangStackFrames,
  rankStructuredPathChannel
} from '../../src/core/stacktrace-signals.mjs';
import {
  rankCandidatesRrf,
  rankFileSymbols,
  scoreSeeds
} from '../../src/core/cbm-rank.mjs';
import { fuseRerankScoresRrf } from '../../src/core/reranker-client.mjs';
import { clearRepoFtsCacheDir } from '../../src/core/sqlite-fts-engine.mjs';

test('multi-language stacktrace parser reconstructs Python, JVM Kotlin/Java, V8 TS, Go, and Rust frames', () => {
  const trace = [
    'Traceback (most recent call last):',
    '  File "/srv/app/workers/billing/settlement_consumer.py", line 42, in consume_settlement',
    'at com.acme.checkout.PricingEngine.calculateTax(PricingEngine.kt:118)',
    'at OrderService.submitFlow (/workspace/services/checkout/order-orchestrator.ts:19:11)',
    'goroutine 1 [running]:',
    'acme/inventory.CompareAndSwapStock(0x1, 0x2)',
    '\t/go/src/engine/inventory/cas_ledger.go:87 +0x44',
    'thread \'main\' panicked at src/storage/wal_writer.rs:205:9:'
  ].join('\n');

  const frames = parseMultiLangStackFrames(trace);
  const files = frames.map((f) => f.filePath);
  assert.ok(files.some((f) => f.endsWith('workers/billing/settlement_consumer.py')));
  assert.ok(files.some((f) => f === 'com/acme/checkout/PricingEngine.kt'));
  assert.ok(files.some((f) => f.endsWith('services/checkout/order-orchestrator.ts')));
  assert.ok(files.some((f) => f.endsWith('engine/inventory/cas_ledger.go')));
  assert.ok(files.some((f) => f === 'src/storage/wal_writer.rs'));

  const repoFiles = [
    'src/main/kotlin/com/acme/checkout/PricingEngine.kt',
    'workers/billing/settlement_consumer.py',
    'services/unrelated/logger.ts'
  ];
  const ranked = rankStructuredPathChannel(repoFiles, {
    explicitPaths: [],
    stackFiles: frames.map((f) => f.lowerFile),
    stackInnermostLast: false,
    basenames: []
  });
  assert.equal(ranked[0]?.file, 'workers/billing/settlement_consumer.py');
  assert.equal(ranked[1]?.file, 'src/main/kotlin/com/acme/checkout/PricingEngine.kt');
});

test('symbol-level Max-Node CSR PPR resists giant 80-function utility hub dilution', () => {
  // File 0: caller.ts (seed), File 1: target-collab.ts (1 dedicated symbol), File 2: giant-utils.ts (80 symbols, high degree)
  const files = ['src/caller.ts', 'src/target-collab.ts', 'src/giant-utils.ts', ...Array.from({ length: 20 }, (_, i) => `src/other-${i}.ts`)];
  const idx = new Map(files.map((f, i) => [f, i]));
  const totalFiles = files.length;

  const symNodes = [
    { id: 1, fileIdx: 0, file: 'src/caller.ts', name: 'runCaller', lowerName: 'runcaller', label: 'Function', qn: 'runCaller', startLine: 1, endLine: 15 },
    { id: 2, fileIdx: 1, file: 'src/target-collab.ts', name: 'verifyFence', lowerName: 'verifyfence', label: 'Function', qn: 'verifyFence', startLine: 1, endLine: 20 }
  ];
  const fileSymbols: number[][] = files.map(() => []);
  fileSymbols[0].push(0);
  fileSymbols[1].push(1);

  // Add 80 tiny utility symbols to giant-utils.ts, with hub symbol #2 called by all 20 other files
  for (let k = 0; k < 80; k++) {
    const sIdx = symNodes.length;
    symNodes.push({
      id: 100 + k,
      fileIdx: 2,
      file: 'src/giant-utils.ts',
      name: `utilHelper${k}`,
      lowerName: `utilhelper${k}`,
      label: 'Function',
      qn: `utilHelper${k}`,
      startLine: k * 4 + 1,
      endLine: k * 4 + 3
    });
    fileSymbols[2].push(sIdx);
  }

  const totalNodes = totalFiles + symNodes.length;
  const rows = Array.from({ length: totalNodes }, () => new Map<number, number>());
  const link = (u: number, v: number, w: number) => {
    rows[u].set(v, w);
    rows[v].set(u, w);
  };

  // caller:runCaller calls verifyFence (df=1) AND utilHelper0 (df=21 hub)
  const callerSymNode = totalFiles + 0;
  const targetSymNode = totalFiles + 1;
  const hubSymNode = totalFiles + 2;
  link(callerSymNode, targetSymNode, Math.log(1 + totalFiles / 2));
  link(callerSymNode, hubSymNode, Math.log(1 + totalFiles / 22));
  for (let i = 3; i < totalFiles; i++) {
    link(i, hubSymNode, Math.log(1 + totalFiles / 22));
  }

  // Build CSR with inverse-degree damping
  const rowPtr = new Int32Array(totalNodes + 1);
  const selfRetain = new Float64Array(totalNodes);
  const cols: number[] = [];
  const vals: number[] = [];
  for (let u = 0; u < totalNodes; u++) {
    let sum = 0;
    for (const w of rows[u].values()) sum += w;
    let moved = 0;
    for (const [v, w] of rows[u].entries()) {
      const trans = (w / sum) / Math.max(1, rows[v].size);
      cols.push(v);
      vals.push(trans);
      moved += trans;
    }
    selfRetain[u] = Math.max(0, 1 - moved);
    rowPtr[u + 1] = cols.length;
  }

  const graph = {
    files,
    idx,
    out: files.map(() => new Map()),
    viaSources: new Map(),
    symGraph: {
      totalFiles,
      symNodes,
      fileSymbols,
      fileIdxCache: idx,
      csr: { n: totalNodes, rowPtr, colIdx: Int32Array.from(cols), val: Float64Array.from(vals), selfRetain }
    }
  };

  const seeds = new Map([['src/caller.ts', 1]]);
  const res = rankCandidatesRrf(graph, {
    seeds,
    lexicalRanked: [{ file: 'src/caller.ts', score: 1, rawScore: 10, seen: false }],
    k: 5
  });

  const rankedFiles = res.topSlice.map((x) => x.file);
  assert.equal(rankedFiles[0], 'src/caller.ts');
  assert.equal(rankedFiles[1], 'src/target-collab.ts', 'Dedicated 1-caller collaborator must outrank 80-function utility hub');
});

test('SERBench Set-Complement excludeFiles partitions seen files strictly behind unseen candidates without erasing graph seeds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zc-nodetest-fts-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'alpha.ts'), 'export function computeInvoiceRebate() { return 42; }\n');
    writeFileSync(join(dir, 'src', 'beta.ts'), 'export function formatInvoiceRebateSummary() { return "ok"; }\n');

    const r1 = scoreSeeds(dir, 'computeInvoiceRebate', { handle: null, files: ['src/alpha.ts', 'src/beta.ts'] });
    assert.ok((r1.get('src/alpha.ts') || 0) > (r1.get('src/beta.ts') || 0));

    const r2 = scoreSeeds(dir, 'computeInvoiceRebate rebate', {
      handle: null,
      files: ['src/alpha.ts', 'src/beta.ts'],
      excludeFiles: ['src/alpha.ts']
    });
    assert.ok((r2.get('src/beta.ts') || 0) > (r2.get('src/alpha.ts') || 0), 'Unseen candidate must strictly outscore seen candidate');
    assert.ok((r2.get('src/alpha.ts') || 0) > 0, 'Seen candidate retains epsilon seed weight so graph walk is not blinded');
  } finally {
    clearRepoFtsCacheDir();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SQLite FTS5 symbol passage ranking locates deep line-350 method over top-of-file boilerplate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zc-deep-func-'));
  try {
    mkdirSync(join(dir, 'pkg'), { recursive: true });
    const lines: string[] = [];
    for (let i = 1; i <= 12; i++) {
      lines.push(`export function boilerplateHelper${i}(input: string) {`);
      for (let j = 0; j < 26; j++) lines.push(`  const step${j} = input.trim();`);
      lines.push('  return step0;');
      lines.push('}');
    }
    // Deep function around line ~350 (> old 64KB / top-of-file blind spot)
    lines.push('export function reconcileQuantumLedgerDiscrepancy(journalId: string, deltaMinorUnits: number) {');
    lines.push('  const voucherChecksum = deltaMinorUnits * 100;');
    lines.push('  return `${journalId}:${voucherChecksum}`;');
    lines.push('}');
    writeFileSync(join(dir, 'pkg', 'monolith.ts'), lines.join('\n'));

    const syms = rankFileSymbols(dir, 'pkg/monolith.ts', 'reconcileQuantumLedgerDiscrepancy voucherChecksum', {
      handle: null,
      limit: 3
    });
    assert.ok(syms.length >= 1);
    assert.equal(syms[0].name, 'reconcileQuantumLedgerDiscrepancy');
    assert.ok(syms[0].startLine > 300);
  } finally {
    clearRepoFtsCacheDir();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unweighted Cormack RRF(k=60) reranker fusion breaks exact rank-sum ties in favor of cross-encoder rank', () => {
  const base = [
    { file: 'a.ts', score: 0.9 },
    { file: 'b.ts', score: 0.8 }
  ];
  // a.ts: init #1 + rerank #2 = 1/61 + 1/62; b.ts: init #2 + rerank #1 = 1/62 + 1/61
  const fused = fuseRerankScoresRrf(base, [
    { index: 1, relevance_score: 0.99 },
    { index: 0, relevance_score: 0.12 }
  ]);
  assert.equal(fused[0].file, 'b.ts');
  assert.equal(fused[1].file, 'a.ts');
});
