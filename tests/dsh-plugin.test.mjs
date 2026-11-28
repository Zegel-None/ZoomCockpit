// DeepSeek Harness (DSH) 原生宿主插件契约、并发安全标记、纯展示函数与错误路径测试
import { afterAll, describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dshPlugin from '../index.js';
import { closeAllCbmHandles, resolveCbmBinary } from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');
const FALLBACK_CBM = resolve(REPO_ROOT, '..', 'DoneGate', 'donegate-v4', 'workflows', '.deps', '_shared', '.bin', 'codebase-memory-mcp.exe');
if (!process.env.COCKPIT_CBM_BIN && resolveCbmBinary(REPO_ROOT) === null) {
  process.env.COCKPIT_CBM_BIN = FALLBACK_CBM;
}

afterAll(() => {
  closeAllCbmHandles();
});

function createMockCordisContext(sessionCwd) {
  const registeredTools = new Map();
  const registeredSkills = [];
  return {
    registeredTools,
    registeredSkills,
    tools: {
      register(tool) {
        registeredTools.set(tool.name, tool);
        return () => registeredTools.delete(tool.name);
      }
    },
    skills: {
      register(skill) {
        registeredSkills.push(skill);
        return () => {};
      }
    },
    workingDirectory: {
      async ensure(_agent, signal) {
        signal?.throwIfAborted?.();
        return sessionCwd;
      }
    },
    get(serviceName) {
      if (serviceName === 'skills') return this.skills;
      return undefined;
    }
  };
}

describe('ZoomCockpit DSH Host Plugin (@local/dsh-zoom-cockpit)', () => {
  it('exports standard Cordis name/inject and registers 4 concurrent-safe tools + bundled skill', () => {
    expect(dshPlugin.name).toBe('zoom-cockpit');
    expect(dshPlugin.inject).toEqual(['tools', 'workingDirectory']);

    const ctx = createMockCordisContext(POLYGLOT_ROOT);
    dshPlugin.apply(ctx);

    expect([...ctx.registeredTools.keys()]).toEqual([
      'cockpit_brief',
      'cockpit_locate',
      'cockpit_zoom',
      'cockpit_impact'
    ]);
    expect(ctx.registeredSkills.length).toBe(1);
    expect(ctx.registeredSkills[0].name).toBe('zoom-cockpit');
    expect(ctx.registeredSkills[0].source).toBe('bundled');

    const sampleArgsByTool = {
      cockpit_brief: {},
      cockpit_locate: { query: 'auth' },
      cockpit_zoom: { targets: ['01'] },
      cockpit_impact: { targets: ['services/gateway/http-router.ts'] }
    };
    for (const [tName, tool] of ctx.registeredTools.entries()) {
      expect(tool.isConcurrencySafe?.(sampleArgsByTool[tName])).toBe(true);
      const callCard = tool.presentCall?.(sampleArgsByTool[tName]);
      expect(callCard?.card).toBe('generic');
    }
  });

  it('executes cockpit_brief, cockpit_locate, cockpit_zoom, and cockpit_impact returning canonical JSON + rendered text', async () => {
    const ctx = createMockCordisContext(POLYGLOT_ROOT);
    dshPlugin.apply(ctx);
    const exec = { agent: {}, signal: new AbortController().signal };

    const briefVal = await ctx.registeredTools.get('cockpit_brief').execute({}, exec);
    expect(briefVal.ok).toBe(true);
    expect(briefVal.tokens).toBeGreaterThan(20);
    const rendered = ctx.registeredTools.get('cockpit_brief').output.render({}, briefVal);
    expect(rendered[0].type).toBe('text');
    expect(rendered[0].text).toContain('polyglot-shop-fixture');

    if (resolveCbmBinary(POLYGLOT_ROOT)) {
      const locVal = await ctx.registeredTools.get('cockpit_locate').execute({
        query: 'submitCheckoutFlow cartPayload duplicate order submission',
        k: 5
      }, exec);
      expect(locVal.ok).toBe(true);
      expect(locVal.results.map((r) => r.file)).toContain('services/checkout/replay-fence.ts');
    }

    const zoomVal = await ctx.registeredTools.get('cockpit_zoom').execute({
      targets: ['engine/inventory/cas_ledger.go:1-15'],
      source: true
    }, exec);
    expect(zoomVal.ok).toBe(true);
    expect(zoomVal.view).toContain('CompareAndSwapStock');

    const impactVal = await ctx.registeredTools.get('cockpit_impact').execute({
      targets: ['services/checkout/outbox-relay.ts']
    }, exec);
    expect(impactVal.ok).toBe(true);
    expect(impactVal.affectedProdCount).toBeGreaterThanOrEqual(2);
    const compactImpact = await ctx.registeredTools.get('cockpit_impact').execute({
      targets: ['services/checkout/outbox-relay.ts'], compact: true, budget: 250
    }, exec);
    expect(compactImpact.ok).toBe(true);
    expect(compactImpact.tokens).toBeLessThanOrEqual(250);
    expect(JSON.parse(compactImpact.view)).toMatchObject({ status: 'ok', production: impactVal.affectedProdCount });
  });

  it('handles bad arguments with ToolArgsError and propagates AbortError cleanly', async () => {
    const ctx = createMockCordisContext(POLYGLOT_ROOT);
    dshPlugin.apply(ctx);
    const exec = { agent: {}, signal: new AbortController().signal };

    await expect(
      ctx.registeredTools.get('cockpit_locate').execute({ query: '   ' }, exec)
    ).rejects.toThrow(/query must be a non-empty string/);

    await expect(
      ctx.registeredTools.get('cockpit_brief').execute({ budget: -5 }, exec)
    ).rejects.toThrow(/budget must be a positive integer/);

    await expect(
      ctx.registeredTools.get('cockpit_zoom').execute({ targets: ['01'], root: './non-existent-repo-xyz' }, exec)
    ).rejects.toThrow(/Repository root does not exist/);

    const ac = new AbortController();
    ac.abort();
    await expect(
      ctx.registeredTools.get('cockpit_brief').execute({}, { agent: {}, signal: ac.signal })
    ).rejects.toThrow();
  });
});
