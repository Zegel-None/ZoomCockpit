import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMultiLangStackFrames,
  rankStructuredPathChannel
} from '../../src/core/stacktrace-signals.mjs';
import { tokenizeDualText } from '../../src/core/body-bm25.mjs';
import { rankCandidatesRrf } from '../../src/core/cbm-rank.mjs';

test('parseMultiLangStackFrames extracts Python, JVM Kotlin/Java, V8 TS, Go, Rust, and C++ frames', () => {
  const trace = [
    'Traceback (most recent call last):',
    '  File "/srv/app/django/db/models/sql/query.py", line 1432, in build_filter',
    '    at org.jetbrains.kotlin.fir.resolve.BodyResolver.resolveCall(BodyResolver.kt:218)',
    '    at AuthController.verifyBearer (src/gateway/token-envelope.ts:44:13)',
    '  --> crates/router/src/core/payments.rs:812:9',
    'github.com/acme/shop/engine/inventory.CompareAndSwapStock(0xc0001)',
    '\t/workspace/engine/inventory/cas_ledger.go:64 +0x12a',
    '#0  0x00005555555551a9 in ExecutionEngine::dispatchOrder () at src/engine/order_book.cpp:193'
  ].join('\n');

  const frames = parseMultiLangStackFrames(trace);
  const files = frames.map((f) => f.file);
  assert.ok(files.some((f) => f.endsWith('django/db/models/sql/query.py')));
  assert.ok(files.some((f) => f.endsWith('org/jetbrains/kotlin/fir/resolve/BodyResolver.kt')));
  assert.ok(files.some((f) => f.endsWith('src/gateway/token-envelope.ts')));
  assert.ok(files.some((f) => f.endsWith('crates/router/src/core/payments.rs')));
  assert.ok(files.some((f) => f.endsWith('engine/inventory/cas_ledger.go')));
  assert.ok(files.some((f) => f.endsWith('src/engine/order_book.cpp')));

  const pool = [
    'src/other/unrelated.kt',
    'compiler/fir/src/org/jetbrains/kotlin/fir/resolve/BodyResolver.kt',
    'django/db/models/sql/query.py'
  ];
  const ranked = rankStructuredPathChannel(
    pool,
    {
      explicitPaths: [],
      stackFiles: frames.map((f) => f.lowerFile),
      stackFrames: frames,
      stackInnermostLast: false,
      basenames: ['bodyresolver.kt', 'query.py']
    },
    { intent: 'trace' }
  );
  assert.equal(ranked.length, 2);
  assert.ok(ranked.some((r) => r.file.endsWith('BodyResolver.kt')));
});

test('tokenizeDualText splits camelCase, snake_case, and retains 3-6 digit status codes', () => {
  const toks = tokenizeDualText('handleGatewayRequest 429 verify_webhook_digest 12');
  assert.ok(toks.includes('handlegatewayrequest'));
  assert.ok(toks.includes('gateway'));
  assert.ok(toks.includes('429'));
  assert.ok(!toks.includes('12'));
  assert.ok(toks.includes('verify_webhook_digest'));
  assert.ok(toks.includes('webhook'));
});

test('rankCandidatesRrf enforces unweighted RRF(k=60), direct tie-break, and SERBench Set-Complement seen partition', () => {
  const graph = {
    files: ['src/direct.ts', 'src/hub.ts', 'src/collab.ts'],
    idx: new Map([
      ['src/direct.ts', 0],
      ['src/hub.ts', 1],
      ['src/collab.ts', 2]
    ]),
    out: [
      new Map([[1, 0.5], [2, 0.5]]),
      new Map([[0, 0.5], [2, 0.5]]),
      new Map([[0, 1.0]])
    ],
    viaSources: new Map()
  };

  // Exact RRF tie between (ftsRank=1, graphRank=2) and (ftsRank=2, graphRank=1) breaks in favor of ftsRank=1
  const lexicalRanked = [
    { file: 'src/direct.ts', score: 0.7, rawScore: 7.0, seen: false },
    { file: 'src/hub.ts', score: 0.3, rawScore: 3.0, seen: false }
  ];
  const r1 = rankCandidatesRrf(graph, { lexicalRanked, k: 3 });
  assert.equal(r1.topSlice[0].file, 'src/direct.ts');

  // Marking src/direct.ts as seen moves it strictly behind unseen files while keeping unseen collaborators ranked
  const r2 = rankCandidatesRrf(graph, {
    lexicalRanked,
    excludeFiles: ['src/direct.ts'],
    k: 3
  });
  assert.notEqual(r2.topSlice[0].file, 'src/direct.ts');
  assert.equal(r2.topSlice[r2.topSlice.length - 1].file, 'src/direct.ts');
  assert.equal(r2.topSlice[r2.topSlice.length - 1].seen, true);
});
