// 多语言 CLI 与双帧 stdio MCP 端到端协议测试
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closeAllCbmHandles,
  dispatchCockpitCommand,
  encodeMcpMessage,
  resolveCbmBinary,
  startCockpitMcp
} from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');
const FALLBACK_CBM = resolve(REPO_ROOT, '..', 'DoneGate', 'donegate-v4', 'workflows', '.deps', '_shared', '.bin', 'codebase-memory-mcp.exe');
if (!process.env.COCKPIT_CBM_BIN && resolveCbmBinary(REPO_ROOT) === null) {
  process.env.COCKPIT_CBM_BIN = FALLBACK_CBM;
}

afterAll(() => {
  closeAllCbmHandles();
});

describe('ZoomCockpit CLI & Dual-Frame stdio MCP', () => {
  it('renders Zoom-0 brief, Zoom-1 group list, Zoom-2 source slice, and polyglot impact radar', () => {
    const brief = dispatchCockpitCommand(['brief', '--json'], POLYGLOT_ROOT);
    expect(brief.exitCode).toBe(0);
    const parsed = JSON.parse(brief.stdout);
    expect(parsed.project).toBe('polyglot-shop-fixture');
    expect(parsed.languages['.ts']).toBeGreaterThanOrEqual(7);
    expect(parsed.languages['.py']).toBeGreaterThanOrEqual(7);
    expect(parsed.languages['.go']).toBeGreaterThanOrEqual(4);

    const z1 = dispatchCockpitCommand(['zoom', '01'], POLYGLOT_ROOT);
    expect(z1.exitCode).toBe(0);
    expect(z1.stdout).toContain('Zoom-1');

    const srcSlice = dispatchCockpitCommand(['zoom', 'services/checkout/replay-fence.ts:1-12', '--source'], POLYGLOT_ROOT);
    expect(srcSlice.exitCode).toBe(0);
    expect(srcSlice.stdout).toContain('acquireSlotFingerprint');

    const impact = dispatchCockpitCommand(['impact', 'workers/billing/double_entry_book.py', '--json'], POLYGLOT_ROOT);
    expect(impact.exitCode).toBe(0);
    const impJson = JSON.parse(impact.stdout);
    const prodFiles = impJson.affectedProdFiles.map((x) => x.file);
    expect(prodFiles).toContain('workers/billing/settlement_consumer.py');
    expect(prodFiles).toContain('workers/billing/refund_reversal.py');
  });

  it('serves initialize, tools/list, and tools/call over both NDJSON and Content-Length MCP frames', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks = [];
    stdout.on('data', (c) => chunks.push(Buffer.from(c)));

    const serverDone = startCockpitMcp({
      root: POLYGLOT_ROOT,
      dispatchCommand: (argv, r) => dispatchCockpitCommand(argv, r),
      stdin,
      stdout
    });

    stdin.write(encodeMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, 'ndjson'));
    stdin.write(encodeMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, 'content-length'));
    stdin.write(encodeMcpMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'zoom', arguments: { targets: ['workers/billing/psp_signature.py:1-15'], source: true } }
    }, 'ndjson'));
    stdin.write(encodeMcpMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'locate', arguments: { query: '' } }
    }, 'ndjson'));
    stdin.end();
    await serverDone;

    const rawOut = Buffer.concat(chunks).toString('utf8');
    expect(rawOut).toContain('"protocolVersion":"2025-03-26"');
    expect(rawOut).toContain('Content-Length:');
    expect(rawOut).toContain('"name":"locate"');
    expect(rawOut).toContain('verify_webhook_digest');
    expect(rawOut).toContain('"isError":true');
  });
});
