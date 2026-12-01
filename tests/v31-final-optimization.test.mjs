// Final-shot optimization unit & integration tests across all 4 priorities + 4-harness MCP protocol compliance
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dshPlugin from '../index.js';
import {
  analyzeImpactRadar,
  buildTsMonorepoEdges,
  checkCbmStatus,
  closeAllCbmHandles,
  cmdBrief,
  cmdCockpitImpact,
  cmdImpact,
  cmdLocate,
  cmdZoom,
  createMcpDispatcher,
  dispatchCockpitCommandAsync,
  isLocalModelsRuntimeEnabled,
  openCbmGraphHandle,
  rankCandidatesRrf,
  resolveCbmBinary,
  scoreGitCommitHistoryChannel
} from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');

function safeRmTemp(dir) {
  closeAllCbmHandles();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* ignore */ }
}

function initTempGitRepo(prefix) {
  const tmp = mkdtempSync(join(tmpdir(), prefix));
  const gitVer = spawnSync('git', ['--version'], { encoding: 'utf8' });
  if (gitVer.status !== 0) return { tmp, hasGit: false };
  spawnSync('git', ['init'], { cwd: tmp });
  spawnSync('git', ['config', 'user.email', 'eval@example.com'], { cwd: tmp });
  spawnSync('git', ['config', 'user.name', 'Eval Bot'], { cwd: tmp });
  return { tmp, hasGit: true };
}

function collectForbiddenSchemaKeywords(node, path = 'root', out = []) {
  if (!node || typeof node !== 'object') return out;
  const forbidden = new Set(['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'format']);
  for (const [k, v] of Object.entries(node)) {
    if (forbidden.has(k)) out.push(`${path}.${k}`);
    if (v && typeof v === 'object') collectForbiddenSchemaKeywords(v, `${path}.${k}`, out);
  }
  return out;
}

afterAll(() => {
  closeAllCbmHandles();
});

describe('Final Optimization — Priority 3: Zero-Model Default, Relative Cache Dir & Explicit Degraded Diagnostics', () => {
  it('defaults local ONNX models to strictly OFF unless explicitly opted in', () => {
    const prevEnable = process.env.COCKPIT_ENABLE_ONNX;
    const prevLocal = process.env.COCKPIT_LOCAL_MODELS;
    delete process.env.COCKPIT_ENABLE_ONNX;
    delete process.env.COCKPIT_LOCAL_MODELS;
    try {
      expect(isLocalModelsRuntimeEnabled({})).toBe(false);
      expect(isLocalModelsRuntimeEnabled({ rerank: true })).toBe(true);
      expect(isLocalModelsRuntimeEnabled({ semanticRecall: true })).toBe(true);
      expect(isLocalModelsRuntimeEnabled({ localModels: true })).toBe(true);
      process.env.COCKPIT_ENABLE_ONNX = '1';
      expect(isLocalModelsRuntimeEnabled({})).toBe(true);
      expect(isLocalModelsRuntimeEnabled({ localModels: false })).toBe(false);
    } finally {
      if (prevEnable === undefined) delete process.env.COCKPIT_ENABLE_ONNX;
      else process.env.COCKPIT_ENABLE_ONNX = prevEnable;
      if (prevLocal === undefined) delete process.env.COCKPIT_LOCAL_MODELS;
      else process.env.COCKPIT_LOCAL_MODELS = prevLocal;
    }
  });

  it('resolves relative COCKPIT_CBM_CACHE_DIR cleanly without degrading and exposes cacheDirWritable in checkCbmStatus', () => {
    const absTarget = join(tmpdir(), `zc-test-rel-cache-${Date.now()}`);
    const tmpRelName = relative(process.cwd(), absTarget);
    const absCache = resolve(tmpRelName);
    const prevCache = process.env.COCKPIT_CBM_CACHE_DIR;
    process.env.COCKPIT_CBM_CACHE_DIR = tmpRelName;
    try {
      const status = checkCbmStatus(POLYGLOT_ROOT);
      expect(status.cbmCacheDir).toBe(absCache);
      expect(status.cacheDirWritable).toBe(true);
      expect(status.localModelsEnabledByDefault).toBe(false);

      if (resolveCbmBinary(POLYGLOT_ROOT)) {
        closeAllCbmHandles();
        const handle = openCbmGraphHandle(POLYGLOT_ROOT, { timeoutMs: 8000 });
        expect(handle).not.toBeNull();
        expect(handle.db).toBeTruthy();
      }
    } finally {
      closeAllCbmHandles();
      if (prevCache === undefined) delete process.env.COCKPIT_CBM_CACHE_DIR;
      else process.env.COCKPIT_CBM_CACHE_DIR = prevCache;
      try { rmSync(absCache, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  it('surfaces explicit degraded: true and degradedReason on rg_fallback when CBM is disabled', () => {
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    process.env.COCKPIT_CBM_BIN = 'disabled';
    closeAllCbmHandles();
    try {
      const res = cmdLocate(POLYGLOT_ROOT, {
        query: 'double_entry_book reconciliation',
        compact: true,
        budget: 2000
      });
      expect(res.exitCode).toBe(0);
      const body = JSON.parse(res.stdout);
      expect(body.mode).toBe('rg_fallback');
      expect(body.degraded).toBe(true);
      expect(body.degradedReason).toBe('cbm_disabled');
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      closeAllCbmHandles();
    }
  });
});

describe('Final Optimization — Priority 1: impact --diff Residual Audit, hubRisk Escalation, Head/Tail Anchor & DSH Fix', () => {
  it('audits git diff for dangling_removed_symbol and signature_changed_callers, and reports suggestedCommands in compact DSH mode', async () => {
    const { tmp, hasGit } = initTempGitRepo('zc-v31-impact-diff-');
    if (!hasGit) return;
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      mkdirSync(join(tmp, 'tests'), { recursive: true });
      writeFileSync(join(tmp, 'src', 'tax.ts'), [
        'export function computeRegionalTax(amount: number) { return amount * 0.1; }',
        'export function formatTaxReceipt(amount: number) { return `$${amount}`; }'
      ].join('\n') + '\n');
      writeFileSync(join(tmp, 'src', 'checkout.ts'), [
        "import { computeRegionalTax, formatTaxReceipt } from './tax.ts';",
        'export function runCheckout(v: number) { return formatTaxReceipt(computeRegionalTax(v)); }'
      ].join('\n') + '\n');
      writeFileSync(join(tmp, 'tests', 'checkout.test.ts'), [
        "import { runCheckout } from '../src/checkout.ts';",
        'export function testCheckout() { return runCheckout(100); }'
      ].join('\n') + '\n');
      spawnSync('git', ['add', '.'], { cwd: tmp });
      spawnSync('git', ['commit', '-m', 'initial tax and checkout'], { cwd: tmp });

      // Clean worktree check
      const clean = analyzeImpactRadar(tmp, [], { diff: true });
      expect(clean.exitCode).toBe(0);
      expect(clean.status).toBe('clean_worktree');

      // Now rename computeRegionalTax -> computeLocalizedTax (dangling!) and change formatTaxReceipt signature (sig-change!)
      writeFileSync(join(tmp, 'src', 'tax.ts'), [
        'export function computeLocalizedTax(amount: number) { return amount * 0.1; }',
        'export function formatTaxReceipt(amount: number, currency: string) { return `${currency}${amount}`; }'
      ].join('\n') + '\n');

      const diffRes = cmdImpact(tmp, { diff: true });
      expect(diffRes.exitCode).toBe(0);
      expect(diffRes.impact.residualWarnings.length).toBeGreaterThanOrEqual(2);
      const kinds = new Map(diffRes.impact.residualWarnings.map((w) => [w.symbol, w.kind]));
      expect(kinds.get('computeRegionalTax')).toBe('dangling_removed_symbol');
      expect(kinds.get('formatTaxReceipt')).toBe('signature_changed_callers');
      expect(diffRes.stdout).toContain('[dangling]');
      expect(diffRes.stdout).toContain('[sig-change]');
      expect(diffRes.stdout).toContain('--- [Tail Summary]');
      expect(diffRes.stdout).toContain('npx vitest run tests/checkout.test.ts');

      // Compact mode + DSH native tool must return suggestedCommands even when compact: true!
      const compactRes = cmdCockpitImpact(tmp, { diff: true, compact: true, budget: 3000 });
      expect(compactRes.exitCode).toBe(0);
      const compactBody = JSON.parse(compactRes.stdout);
      expect(compactBody.residualWarnings?.length).toBeGreaterThanOrEqual(2);

      const registered = new Map();
      const mockCtx = {
        tools: { register: (t) => { registered.set(t.name, t); return () => {}; } },
        workingDirectory: { ensure: async () => tmp },
        get: () => undefined
      };
      dshPlugin.apply(mockCtx);
      const dshOut = await registered.get('cockpit_impact').execute(
        { diff: true, compact: true, budget: 3000 },
        { agent: {}, signal: new AbortController().signal }
      );
      expect(dshOut.ok).toBe(true);
      expect(dshOut.residualWarningCount).toBeGreaterThanOrEqual(2);
      expect(dshOut.suggestedCommands).toContain('npx vitest run tests/checkout.test.ts');
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('triggers hubRisk [hub:escalate-tests] when fan-in reaches high threshold (>=12 prod callers)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v31-hubrisk-'));
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      writeFileSync(join(tmp, 'src', 'core-auth.ts'), 'export function verifySessionToken(tok: string) { return tok.length > 0; }\n');
      for (let i = 0; i < 13; i++) {
        writeFileSync(join(tmp, 'src', `handler_${i}.ts`), `import { verifySessionToken } from './core-auth.ts';\nexport const h${i} = () => verifySessionToken('x');\n`);
      }
      const res = cmdImpact(tmp, { targets: ['src/core-auth.ts'] });
      expect(res.exitCode).toBe(0);
      expect(res.impact.hubRisk.level).toBe('high');
      expect(res.impact.hubRisk.tag).toBe('[hub:escalate-tests]');
      expect(res.stdout).toContain('[hub:escalate-tests]');
    } finally {
      safeRmTemp(tmp);
    }
  });
});

describe('Final Optimization — Priority 2: brief --focus auto Compaction Recovery & Multi-File Compact Skeleton', () => {
  it('recovers uncommitted git working set via brief --focus auto and banners dirty files on global brief', () => {
    const { tmp, hasGit } = initTempGitRepo('zc-v31-focus-auto-');
    if (!hasGit) return;
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      writeFileSync(join(tmp, 'src', 'ledger.ts'), 'export function postLedgerEntry(id: string) { return id; }\n');
      writeFileSync(join(tmp, 'src', 'invoice.ts'), "import { postLedgerEntry } from './ledger.ts';\nexport function issueInvoice(id: string) { return postLedgerEntry(id); }\n");
      spawnSync('git', ['add', '.'], { cwd: tmp });
      spawnSync('git', ['commit', '-m', 'init ledger'], { cwd: tmp });

      const cleanAuto = cmdBrief(tmp, { focus: 'auto', json: true });
      expect(cleanAuto.exitCode).toBe(0);
      expect(JSON.parse(cleanAuto.stdout).focus.mode).toBe('auto_clean');

      // Dirty src/ledger.ts
      writeFileSync(join(tmp, 'src', 'ledger.ts'), 'export function postLedgerEntry(id: string, note: string) { return `${id}:${note}`; }\n');

      const dirtyAutoJson = cmdBrief(tmp, { focus: 'auto', json: true });
      expect(dirtyAutoJson.exitCode).toBe(0);
      const parsed = JSON.parse(dirtyAutoJson.stdout);
      expect(parsed.focus.mode).toBe('auto_git_diff');
      expect(parsed.focus.dirtyFiles).toContain('src/ledger.ts');
      expect(parsed.focus.recovery.dirtyCount).toBe(1);
      expect(parsed.focus.recovery.affectedProdCount).toBeGreaterThanOrEqual(1);

      const dirtyAutoMd = cmdBrief(tmp, { focus: 'auto', budget: 2500 });
      expect(dirtyAutoMd.exitCode).toBe(0);
      expect(dirtyAutoMd.stdout).toContain('Active Working Set');
      expect(dirtyAutoMd.stdout).toContain('src/ledger.ts');

      const globalBriefMd = cmdBrief(tmp, { budget: 2500 });
      expect(globalBriefMd.exitCode).toBe(0);
      expect(globalBriefMd.stdout).toContain('brief --focus auto');
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('supports multi-file zoom --skeleton --compact with lightweight AST fallback', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v31-multiskel-'));
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    process.env.COCKPIT_CBM_BIN = 'disabled';
    closeAllCbmHandles();
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      writeFileSync(join(tmp, 'src', 'alpha.ts'), 'export function alphaWorker() {\n  return 1;\n}\n');
      writeFileSync(join(tmp, 'src', 'beta.ts'), 'export class BetaRunner {\n  run() {\n    return 2;\n  }\n}\n');

      const res = cmdZoom(tmp, { targets: ['src/alpha.ts', 'src/beta.ts'], skeleton: true, compact: true, budget: 2000 });
      expect(res.exitCode).toBe(0);
      const body = JSON.parse(res.stdout);
      expect(body.status).toBe('ok');
      expect(body.mode).toBe('multi_outline');
      expect(body.results.length).toBe(2);
      expect(body.results[0].file).toBe('src/alpha.ts');
      expect(body.results[0].symbols.some((s) => s.name === 'alphaWorker')).toBe(true);
      expect(body.results[1].file).toBe('src/beta.ts');
      expect(body.results[1].symbols.some((s) => s.name === 'BetaRunner')).toBe(true);
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      safeRmTemp(tmp);
    }
  });
});

describe('Final Optimization — Priority 4: TS Monorepo Workspaces/Exports/Extends & Git Commit Lexical Channel', () => {
  it('resolves tsconfig extends, workspace package exports subpath & wildcard imports across packages', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v31-monorepo-'));
    try {
      writeFileSync(join(tmp, 'package.json'), JSON.stringify({
        name: 'mono-root',
        workspaces: ['packages/*']
      }, null, 2));
      writeFileSync(join(tmp, 'tsconfig.base.json'), JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@shared/*': ['packages/shared/src/*'] }
        }
      }, null, 2));
      writeFileSync(join(tmp, 'tsconfig.json'), JSON.stringify({
        extends: './tsconfig.base.json'
      }, null, 2));
      mkdirSync(join(tmp, 'packages', 'shared', 'src', 'utils'), { recursive: true });
      mkdirSync(join(tmp, 'packages', 'app', 'src'), { recursive: true });
      writeFileSync(join(tmp, 'packages', 'shared', 'package.json'), JSON.stringify({
        name: '@acme/shared',
        exports: {
          '.': { import: './src/index.ts' },
          './money': './src/money.ts',
          './utils/*': './src/utils/*.ts'
        }
      }, null, 2));
      writeFileSync(join(tmp, 'packages', 'shared', 'src', 'index.ts'), "export * from './money';\n");
      writeFileSync(join(tmp, 'packages', 'shared', 'src', 'money.ts'), 'export function calcMoney(x: number) { return x; }\n');
      writeFileSync(join(tmp, 'packages', 'shared', 'src', 'utils', 'round.ts'), 'export function roundCents(x: number) { return Math.round(x); }\n');
      writeFileSync(join(tmp, 'packages', 'app', 'src', 'main.ts'), [
        "import { calcMoney } from '@acme/shared/money';",
        "import { roundCents } from '@acme/shared/utils/round';",
        "import { calcMoney as m2 } from '@shared/money';",
        'export const total = roundCents(calcMoney(10) + m2(20));'
      ].join('\n') + '\n');

      const files = [
        'packages/shared/src/index.ts',
        'packages/shared/src/money.ts',
        'packages/shared/src/utils/round.ts',
        'packages/app/src/main.ts'
      ];
      const idx = new Map(files.map((f, i) => [f, i]));
      const edges = buildTsMonorepoEdges(tmp, files, idx);
      const fromMain = edges.filter((e) => e.u === idx.get('packages/app/src/main.ts')).map((e) => files[e.v]);
      expect(fromMain).toContain('packages/shared/src/money.ts');
      expect(fromMain).toContain('packages/shared/src/utils/round.ts');
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('scores Git commit history channel and fuses commitRanked into Cormack RRF', () => {
    const { tmp, hasGit } = initTempGitRepo('zc-v31-commit-chan-');
    if (!hasGit) return;
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      writeFileSync(join(tmp, 'src', 'unrelated.ts'), 'export function noop() { return false; }\n');
      spawnSync('git', ['add', 'src/unrelated.ts'], { cwd: tmp });
      spawnSync('git', ['commit', '-m', 'chore add unrelated helper'], { cwd: tmp });

      writeFileSync(join(tmp, 'src', 'cache_evictor.ts'), 'export function dropItem() { return true; }\n');
      spawnSync('git', ['add', 'src/cache_evictor.ts'], { cwd: tmp });
      spawnSync('git', ['commit', '-m', 'fix stampede thundering herd eviction timeout'], { cwd: tmp });

      const files = ['src/cache_evictor.ts', 'src/unrelated.ts'];
      const commitRanked = scoreGitCommitHistoryChannel(tmp, ['stampede', 'thundering', 'eviction'], files);
      expect(commitRanked.length).toBe(1);
      expect(commitRanked[0].file).toBe('src/cache_evictor.ts');

      const graph = { files, idx: new Map(files.map((f, i) => [f, i])), out: files.map(() => new Map()), viaSources: new Map() };
      const fused = rankCandidatesRrf(graph, { commitRanked, k: 5 });
      expect(fused.topSlice[0].file).toBe('src/cache_evictor.ts');
      expect(fused.topSlice[0].channels.commitRank).toBe(1);
    } finally {
      safeRmTemp(tmp);
    }
  });
});

describe('Final Optimization — 4-Harness MCP Protocol Compliance', () => {
  it('enforces DSH 8-keyword JSON Schema subset, 4-flag annotations, concise <=160-char English descriptions, and initialize instructions', async () => {
    const dispatch = createMcpDispatcher({
      root: POLYGLOT_ROOT,
      dispatchCommand: (argv, r) => dispatchCockpitCommandAsync(argv, r)
    });

    const initReply = dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    expect(typeof initReply.result.instructions).toBe('string');
    expect(initReply.result.instructions).toContain('impact(diff:true)');
    expect(initReply.result.instructions).toContain('brief(focus:"auto")');

    const listReply = dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const tools = listReply.result.tools;
    expect(tools.length).toBe(4);
    for (const t of tools) {
      expect(t.outputSchema).toBeUndefined();
      expect(t.description.split('\n')[0].length).toBeLessThanOrEqual(160);
      expect(t.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      });
      const forbidden = collectForbiddenSchemaKeywords(t.inputSchema, t.name);
      expect(forbidden).toEqual([]);
    }

    // Verify multi-file compact skeleton works over MCP
    const zoomReply = await dispatch({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'zoom',
        arguments: {
          targets: ['services/checkout/replay-fence.ts', 'services/checkout/outbox-relay.ts'],
          skeleton: true,
          compact: true,
          budget: 2500
        }
      }
    });
    expect(zoomReply.result.isError).toBeUndefined();
    const zBody = JSON.parse(zoomReply.result.content[0].text);
    expect(zBody.mode).toBe('multi_outline');
    expect(zBody.results.length).toBe(2);
  });
});
