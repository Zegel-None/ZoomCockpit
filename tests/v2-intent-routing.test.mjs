// v2 Intent Routing, Changed-File Impact Fusion, Bidirectional Anchor & One-Hop Symbols tests (Puzzle 3)
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpDispatcher, dispatchCockpitCommand } from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');

describe('ZoomCockpit v2 Intent Routing & One-Hop Coordinates (Puzzle 3)', () => {
  it('auto-detects test intent and preserves matched test files in CBM mode', () => {
    const res = dispatchCockpitCommand(
      ['locate', 'unit test vitest rank skeleton', '--compact', '--k', '10'],
      REPO_ROOT
    );
    expect(res.exitCode).toBe(0);
    const body = JSON.parse(res.stdout);
    expect(body.status).toBe('ok');
    expect(body.intent).toBe('test');
    expect(body.results.some((r) => r.file.startsWith('tests/'))).toBe(true);
  });

  it('fuses changed-file callers and multi-hop tests directly into locate results', () => {
    const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
    const out = dispatch({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'locate',
        arguments: {
          root: POLYGLOT_ROOT,
          compact: true,
          query: 'order orchestrator replay fence',
          changed: ['services/checkout/replay-fence.ts'],
          k: 10
        }
      }
    }).result;
    const body = JSON.parse(out.content[0].text);
    expect(body.status).toBe('ok');
    expect(body.intent).toBe('impact');
    const files = body.results.map((r) => r.file);
    expect(files).toContain('services/checkout/order-orchestrator.ts');
  });

  it('supports bidirectional anchor neighborhood and graceful fallback when anchor is unindexed', () => {
    // Leaf file replay-fence.ts has incoming importer order-orchestrator.ts
    const bi = dispatchCockpitCommand(
      ['locate', 'order orchestrator', '--compact', '--anchor', 'services/checkout/replay-fence.ts', '--anchor-mode', 'both'],
      POLYGLOT_ROOT
    );
    expect(bi.exitCode).toBe(0);
    const biBody = JSON.parse(bi.stdout);
    expect(biBody.status).toBe('ok');
    expect(biBody.results.some((r) => r.file === 'services/checkout/order-orchestrator.ts')).toBe(true);

    // Unindexed anchor in both mode falls back gracefully to global BM25+PPR instead of empty failure
    const fb = dispatchCockpitCommand(
      ['locate', 'handleGatewayRequest rate limit', '--compact', '--anchor', 'nonexistent/file.ts', '--anchor-mode', 'both'],
      POLYGLOT_ROOT
    );
    expect(fb.exitCode).toBe(0);
    const fbBody = JSON.parse(fb.stdout);
    expect(fbBody.status).toBe('ok');
    expect(fbBody.anchorFallback).toBe('anchor_not_indexed');
    expect(fbBody.results[0].file).toBe('services/gateway/http-router.ts');
  });

  it('attaches one-hop exported symbol line coordinates when withSymbols is enabled', () => {
    const res = dispatchCockpitCommand(
      ['locate', 'handleGatewayRequest 429 retryAfterMs', '--compact', '--with-symbols', '--k', '3'],
      POLYGLOT_ROOT
    );
    expect(res.exitCode).toBe(0);
    const body = JSON.parse(res.stdout);
    expect(body.status).toBe('ok');
    expect(body.results[0].file).toBe('services/gateway/http-router.ts');
    expect(Array.isArray(body.results[0].symbols)).toBe(true);
    expect(body.results[0].symbols.some((s) => s.name === 'handleGatewayRequest' && s.startLine > 0)).toBe(true);
  });
});
