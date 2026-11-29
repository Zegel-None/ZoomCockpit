// v2 Focus Brief & Session Seen Read-Masking unit/MCP tests (Puzzle 2)
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpDispatcher, dispatchCockpitCommand, estimateTokens } from '../src/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'zc-v2-seen-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('ZoomCockpit v2 Focus Brief & Seen Read-Masking (Puzzle 2)', () => {
  it('renders a token-budgeted focus brief around seed files and queries', () => {
    const fileFocused = dispatchCockpitCommand(
      ['brief', '--focus', 'services/checkout/order-orchestrator.ts', '--budget', '1200'],
      POLYGLOT_ROOT
    );
    expect(fileFocused.exitCode).toBe(0);
    expect(fileFocused.stdout).toContain('任务焦点地图');
    expect(fileFocused.stdout).toContain('services/checkout/order-orchestrator.ts');
    expect(estimateTokens(fileFocused.stdout)).toBeLessThanOrEqual(1250);

    const jsonFocused = dispatchCockpitCommand(
      ['brief', '--focus', 'services/checkout/order-orchestrator.ts', '--json'],
      POLYGLOT_ROOT
    );
    expect(jsonFocused.exitCode).toBe(0);
    const body = JSON.parse(jsonFocused.stdout);
    expect(body.focus.mode).toBe('files');
    expect(body.focus.files[0].file).toBe('services/checkout/order-orchestrator.ts');
    expect(body.focus.files.length).toBeGreaterThanOrEqual(2);

    const queryFocused = dispatchCockpitCommand(
      ['brief', '--focus', 'handleGatewayRequest rate limit', '--json'],
      POLYGLOT_ROOT
    );
    expect(queryFocused.exitCode).toBe(0);
    const qBody = JSON.parse(queryFocused.stdout);
    expect(qBody.focus.mode).toBe('query');
    expect(qBody.focus.files[0].file).toBe('services/gateway/http-router.ts');
  });

  it('supports CLI --exclude-seen and --include-tests on locate', () => {
    const repo = makeTempRepo({
      'src/alpha.ts': 'export function syncLedger() { return "syncLedger"; }\n',
      'src/beta.ts': 'export function syncLedger() { return "syncLedger"; }\n',
      'tests/ledger.test.ts': 'export function testSyncLedger() { return "syncLedger"; }\n'
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      const masked = dispatchCockpitCommand(
        ['locate', 'syncLedger', '--compact', '--exclude-seen', 'src/alpha.ts'],
        repo
      );
      expect(masked.exitCode).toBe(0);
      const maskedBody = JSON.parse(masked.stdout);
      expect(maskedBody.results[0].file).toBe('src/beta.ts');

      const withTests = dispatchCockpitCommand(
        ['locate', 'syncLedger', '--compact', '--include-tests'],
        repo
      );
      expect(withTests.exitCode).toBe(0);
      const files = JSON.parse(withTests.stdout).results.map((r) => r.file);
      expect(files).toContain('tests/ledger.test.ts');
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('auto-tracks seen files across MCP zoom -> locate and invalidates when modified on disk', () => {
    const repo = makeTempRepo({
      'src/alpha.ts': 'export function reconcileToken() { return "reconcileToken alpha"; }\n',
      'src/bravo.ts': 'export function reconcileToken() { return "reconcileToken bravo"; }\n'
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
      const call = (name, args) => dispatch({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name, arguments: { root: repo, ...args } }
      }).result;

      // Initial locate returns alpha before bravo (equal length, tie broken lexicographically)
      const first = JSON.parse(call('locate', { query: 'reconcileToken', compact: true }).content[0].text);
      expect(first.results[0].file).toBe('src/alpha.ts');

      // Zooming src/alpha.ts marks it as seen in this MCP session
      const zoomed = call('zoom', { targets: ['src/alpha.ts:1-1'], source: true, compact: true });
      expect(zoomed.isError).toBeFalsy();

      // Next locate automatically downweights src/alpha.ts so src/bravo.ts rises to Rank 1
      const second = JSON.parse(call('locate', { query: 'reconcileToken', compact: true }).content[0].text);
      expect(second.results[0].file).toBe('src/bravo.ts');

      // Explicit includeSeen: true restores src/alpha.ts
      const optOut = JSON.parse(call('locate', { query: 'reconcileToken', compact: true, includeSeen: true }).content[0].text);
      expect(optOut.results[0].file).toBe('src/alpha.ts');

      // Editing src/alpha.ts on disk invalidates the session seen stamp so it resurfaces automatically
      writeFileSync(
        join(repo, 'src/alpha.ts'),
        'export function reconcileToken() { return "reconcileToken alpha updated reconcileToken"; }\n',
        'utf8'
      );
      const afterEdit = JSON.parse(call('locate', { query: 'reconcileToken', compact: true }).content[0].text);
      expect(afterEdit.results[0].file).toBe('src/alpha.ts');
    } finally {
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
