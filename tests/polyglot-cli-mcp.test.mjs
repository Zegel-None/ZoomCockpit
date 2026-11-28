// 多语言 CLI 与双帧 stdio MCP 端到端协议测试
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closeAllCbmHandles,
  computeQuickRepoFingerprint,
  createMcpDispatcher,
  dispatchCockpitCommand,
  encodeMcpMessage,
  estimateTokens,
  openCbmGraphHandle,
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
  it('returns ranked compact candidates and bounded live source over MCP', () => {
    const argumentsRoot = POLYGLOT_ROOT;
    const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
    const call = (name, args) => dispatch({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name, arguments: { root: argumentsRoot, compact: true, ...args } }
    }).result;
    const query = 'handleGatewayRequest 429 retryAfterMs rate limit route';
    const ranked = call('locate', { query, k: 5, budget: 240 });
    const rankedText = ranked.content[0].text;
    const payload = JSON.parse(rankedText);
    expect(payload.status).toBe('ok');
    expect(payload.results.length).toBeGreaterThan(0);
    expect(estimateTokens(rankedText)).toBeLessThanOrEqual(240);
    expect(payload.results[0].file).toBe('services/gateway/http-router.ts');
    expect(payload.results[0].terms?.length || payload.results[0].via).toBeTruthy();
    const source = call('zoom', { targets: [`${payload.results[0].file}:1-3`], source: true, budget: 180 });
    const slice = JSON.parse(source.content[0].text).results[0];
    expect(slice).toMatchObject({ file: payload.results[0].file, startLine: 1, endLine: 3 });
    expect(slice.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(slice.source.split('\n')).toHaveLength(3);
    expect(estimateTokens(source.content[0].text)).toBeLessThanOrEqual(180);
    const same = call('zoom', { targets: [`${slice.file}:3-3`], source: true, expectedSha256: slice.sha256 });
    expect(JSON.parse(same.content[0].text).results[0]).toMatchObject({ startLine: 3, endLine: 3, sha256: slice.sha256 });
    const changed = call('zoom', { targets: [`${slice.file}:3-3`], source: true, expectedSha256: '0'.repeat(64) });
    expect(changed.isError).toBe(true);
    expect(JSON.parse(changed.content[0].text).results[0]).toEqual({
      target: `${slice.file}:3-3`, status: 'stale_source', sha256: slice.sha256
    });

    const outline = call('zoom', { targets: [slice.file], skeleton: true, symbol: 'handleGatewayRequest', budget: 180 });
    const coordinates = JSON.parse(outline.content[0].text);
    expect(coordinates).toMatchObject({ status: 'ok', file: slice.file, sha256: slice.sha256, origin: 'index' });
    expect(coordinates.results).toEqual([
      { name: 'handleGatewayRequest', label: 'Function', startLine: 14, endLine: 28 }
    ]);
    const verified = call('zoom', {
      targets: [`${slice.file}:14-14`], source: true, expectedSha256: coordinates.sha256
    });
    expect(JSON.parse(verified.content[0].text).results[0].source).toContain('handleGatewayRequest');

    const exactArgs = { targets: [slice.file], source: true, symbol: 'handleGatewayRequest', evidence: true };
    const direct = call('zoom', exactArgs);
    const ordinary = call('zoom', { targets: [`${slice.file}:14-28`], source: true, evidence: true });
    expect(JSON.parse(direct.content[0].text).results[0]).toEqual({
      ...JSON.parse(ordinary.content[0].text).results[0], symbol: 'handleGatewayRequest'
    });
    const directHint = JSON.parse(call('zoom', { ...exactArgs, budget: 95 }).content[0].text);
    expect(directHint).toMatchObject({ status: 'budget_exceeded', file: slice.file, startLine: 14, endLine: 28, fallback: 'read_subrange' });
    expect(call('zoom', { ...exactArgs, budget: directHint.minimumBudget }).content[0].text).toBe(direct.content[0].text);
    const partialName = call('zoom', { ...exactArgs, symbol: 'GatewayRequest' });
    expect(JSON.parse(partialName.content[0].text).results[0]).toMatchObject({ status: 'symbol_not_found', fallback: 'workspace_search' });
    const invalidTarget = call('zoom', { ...exactArgs, targets: [`${slice.file}:14-28`] });
    expect(JSON.parse(invalidTarget.content[0].text).results[0].status).toBe('file_required');
    const outdated = call('zoom', { ...exactArgs, expectedSha256: '0'.repeat(64) });
    expect(JSON.parse(outdated.content[0].text).results[0].status).toBe('stale_source');

    const target = `${slice.file}:14-28`;
    const initial = call('zoom', { targets: [target], source: true, evidence: true });
    const stored = JSON.parse(initial.content[0].text).results[0];
    expect(stored.evidenceId).toMatch(/^z2\.[A-Za-z0-9_-]{64}$/);
    expect(stored.source).toContain('handleGatewayRequest');
    const unchanged = call('zoom', { targets: [target], source: true, priorEvidenceId: stored.evidenceId });
    expect(unchanged.isError).toBeFalsy();
    expect(JSON.parse(unchanged.content[0].text).results).toEqual([
      { file: slice.file, startLine: 14, endLine: 28, status: 'unchanged' }
    ]);
    const differentRange = call('zoom', {
      targets: [`${slice.file}:14-25`], source: true, priorEvidenceId: stored.evidenceId
    });
    expect(differentRange.isError).toBe(true);
    expect(JSON.parse(differentRange.content[0].text).results).toEqual([
      { file: slice.file, startLine: 14, endLine: 25, status: 'stale_evidence', fallback: 'relocate' }
    ]);
    const insufficient = call('zoom', { targets: [target], source: true, evidence: true, budget: 35 });
    expect(JSON.parse(insufficient.content[0].text)).toEqual({ status: 'budget_exceeded' });
  });

  it('limits anchored retrieval to outgoing graph dependencies', () => {
    const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
    const anchor = 'services/checkout/order-orchestrator.ts';
    const result = dispatch({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'locate', arguments: { root: POLYGLOT_ROOT, compact: true, query: 'replay fence', anchor } }
    }).result;
    const payload = JSON.parse(result.content[0].text);
    expect(payload.status).toBe('ok');
    expect(payload.results[0]).toMatchObject({
      file: 'services/checkout/replay-fence.ts', via: { from: anchor, type: 'IMPORTS' }
    });
    expect(payload.results.map(({ file }) => file).sort()).toEqual([
      'services/checkout/outbox-relay.ts', 'services/checkout/pricing-rules.ts', 'services/checkout/replay-fence.ts'
    ]);
  });

  it('reports empty retrieval, insufficient budget and stale ranges explicitly', () => {
    const query = 'handleGatewayRequest 429 retryAfterMs rate limit route';
    const tiny = dispatchCockpitCommand(['locate', query, '--budget', '30', '--compact'], POLYGLOT_ROOT);
    expect(JSON.parse(tiny.stdout).status).toBe('budget_exceeded');
    const empty = dispatchCockpitCommand(['locate', 'qzxvplmmutbnr', '--compact'], POLYGLOT_ROOT);
    expect(empty.exitCode).toBe(1);
    expect(JSON.parse(empty.stdout)).toMatchObject({ status: 'no_candidates', results: [] });
    const stale = dispatchCockpitCommand(['zoom', 'services/gateway/http-router.ts:1-9000', '--compact', '--source'], POLYGLOT_ROOT);
    expect(stale.exitCode).toBe(1);
    expect(JSON.parse(stale.stdout).results[0].status).toBe('range_outside_file');
  });

  it('checks saved source coordinates against the selected root after a fork, edit or rename', () => {
    const parent = mkdtempSync(join(tmpdir(), 'zoom-cockpit-coordinates-'));
    const original = join(parent, 'original');
    const fork = join(parent, 'fork');
    const file = 'entry.ts';
    const renamed = 'moved.ts';
    const source = (root, target, ...flags) => {
      const argv = ['zoom', target, '--source', '--compact', ...flags];
      return JSON.parse(dispatchCockpitCommand(argv, root).stdout).results[0];
    };
    try {
      mkdirSync(original);
      mkdirSync(fork);
      const code = 'export const original = true;\n';
      writeFileSync(join(original, file), code);
      writeFileSync(join(fork, file), 'export const forked = true;\n');
      const saved = source(original, 'entry.ts:1-1', '--evidence');
      expect(saved.source).toContain('original');
      expect(source(fork, 'entry.ts:1-1', '--expect-sha256', saved.sha256).status).toBe('stale_source');
      // Identical bytes still belong to distinct worktrees.
      writeFileSync(join(fork, file), code);
      const prior = ['--prior-evidence-id', saved.evidenceId];
      expect(source(fork, 'entry.ts:1-1', ...prior)).not.toHaveProperty('source');
      expect(source(fork, 'entry.ts:1-1', ...prior).status).toBe('stale_evidence');
      expect(source(fork, 'entry.ts:1-1', ...prior, '--relocate-identical').status).toBe('stale_evidence');

      writeFileSync(join(original, file), '// moved by one line\nexport const original = true;\n');
      expect(source(original, 'entry.ts:1-1', '--expect-sha256', saved.sha256).status).toBe('stale_source');
      expect(source(original, 'entry.ts:1-1', ...prior).status).toBe('stale_evidence');
      expect(source(original, 'entry.ts:2-2', ...prior).status).toBe('stale_evidence');
      expect(source(original, 'entry.ts:2-2').source).toBe(saved.source);
      renameSync(join(original, file), join(original, renamed));
      expect(source(original, 'entry.ts:1-1', ...prior).status).toBe('unavailable');
      expect(source(original, 'moved.ts:2-2').source).toBe(saved.source);
    } finally {
      for (const path of [join(original, file), join(original, renamed), join(fork, file)]) {
        try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      for (const path of [original, fork, parent]) {
        try { rmdirSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
  });

  it('finds a unique identical source slice without graph recovery or source retransmission', () => {
    const root = mkdtempSync(join(tmpdir(), 'zoom-cockpit-identical-'));
    const file = join(root, 'entry.ts');
    const read = (target, ...flags) => {
      const result = dispatchCockpitCommand(['zoom', target, '--source', '--compact', ...flags], root);
      return JSON.parse(result.stdout).results[0];
    };
    try {
      const code = "export function keepSource() {\n  return 'stable';\n}\n";
      writeFileSync(file, code);
      const saved = read('entry.ts:1-3', '--evidence');
      const legacyId = createHash('sha256').update(JSON.stringify([
        'zoom-source-v1', realpathSync(root), 'entry.ts', 1, 3, saved.sha256
      ])).digest('hex');
      expect(read('entry.ts:1-3', '--prior-evidence-id', legacyId).status).toBe('unchanged');
      const find = ['--prior-evidence-id', saved.evidenceId, '--relocate-identical'];

      writeFileSync(file, '// added first line\n' + code + '// changed elsewhere\n');
      const relocated = read('entry.ts:1-3', ...find);
      expect(relocated).toMatchObject({ file: 'entry.ts', startLine: 2, endLine: 4, status: 'identical_source' });
      expect(relocated).not.toHaveProperty('source');
      expect(read('entry.ts:2-4', '--prior-evidence-id', relocated.evidenceId).status).toBe('unchanged');
      expect(read('entry.ts:2-4', ...find).status).toBe('stale_evidence');
      expect(read('entry.ts:1-3', '--prior-evidence-id', legacyId, '--relocate-identical').status).toBe('stale_evidence');

      writeFileSync(file, '// duplicate\n' + code + '\n' + code);
      expect(read('entry.ts:1-3', ...find).status).toBe('stale_evidence');
      writeFileSync(file, '// many windows\n'.repeat(10003) + code);
      expect(read('entry.ts:1-3', ...find).status).toBe('stale_evidence');
    } finally {
      unlinkSync(file);
      rmdirSync(root);
    }
  });

  it('returns when the index lock outlasts the tool time budget', () => {
    const root = mkdtempSync(join(tmpdir(), 'zoom-cockpit-index-root-'));
    const cache = mkdtempSync(join(tmpdir(), 'zoom-cockpit-index-cache-'));
    const key = createHash('sha256').update(realpathSync(root)).digest('hex').slice(0, 16);
    const lock = join(cache, `repo-${key}.lock`);
    const saved = process.env.COCKPIT_CBM_CACHE_DIR;
    process.env.COCKPIT_CBM_CACHE_DIR = cache;
    try {
      writeFileSync(lock, JSON.stringify({ pid: process.pid }));
      const started = performance.now();
      expect(openCbmGraphHandle(root, { timeoutMs: 30 })).toBeNull();
      expect(performance.now() - started).toBeLessThan(1000);
    } finally {
      if (saved === undefined) delete process.env.COCKPIT_CBM_CACHE_DIR;
      else process.env.COCKPIT_CBM_CACHE_DIR = saved;
      unlinkSync(lock);
      rmdirSync(cache);
      rmdirSync(root);
    }
  });

  it('refreshes a moved exact symbol in the same call and rejects ambiguous or unbounded recovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'zoom-cockpit-recover-'));
    const file = join(root, 'entry.ts');
    const cache = mkdtempSync(join(tmpdir(), 'zoom-cockpit-recover-cache-'));
    const key = createHash('sha256').update(realpathSync(root)).digest('hex').slice(0, 16);
    const slot = join(cache, `repo-${key}`);
    const ready = join(slot, 'zc-ready.json');
    const dbPath = join(slot, 'fixture.db');
    const previousCache = process.env.COCKPIT_CBM_CACHE_DIR;
    process.env.COCKPIT_CBM_CACHE_DIR = cache;
    mkdirSync(slot);
    const seedIndex = (spans) => {
      closeAllCbmHandles();
      const db = new DatabaseSync(dbPath);
      try {
        db.exec('CREATE TABLE IF NOT EXISTS nodes (id INTEGER PRIMARY KEY, project, file_path, name, label, start_line, end_line, properties); DELETE FROM nodes');
        const insert = db.prepare('INSERT INTO nodes VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)');
        for (const [label, start, end] of spans) insert.run('fixture', 'entry.ts', 'resolvePosition', label, start, end, '{}');
      } finally {
        db.close();
      }
      writeFileSync(ready, JSON.stringify({ project: 'fixture', dbPath, fp: computeQuickRepoFingerprint(root) }));
    };
    const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
    const call = (target, options) => dispatch({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'zoom', arguments: { root, targets: [target], source: true, compact: true, ...options } }
    }).result;
    const parse = (reply) => JSON.parse(reply.content[0].text);
    try {
      writeFileSync(file, "export function resolvePosition() {\n  return 'old';\n}\n");
      const receipt = parse(call('entry.ts:1-3', { evidence: true })).results[0];
      const recovery = { priorEvidenceId: receipt.evidenceId, recoverSymbol: 'resolvePosition' };
      expect(parse(call('entry.ts:1-3', recovery)).results[0].status).toBe('unchanged');

      writeFileSync(file, "// moved\n\nexport function resolvePosition() {\n  return 'current';\n}\n");
      seedIndex([['Function', 3, 5]]);
      const reply = call('entry.ts:1-3', recovery);
      const fresh = parse(reply).results[0];
      expect(reply.isError).toBeFalsy();
      expect(fresh).toMatchObject({
        file: 'entry.ts', startLine: 3, endLine: 5, status: 'refreshed', symbol: 'resolvePosition',
        source: "export function resolvePosition() {\n  return 'current';\n}"
      });
      expect(fresh.evidenceId).not.toBe(receipt.evidenceId);
      expect(parse(call('entry.ts:3-5', { ...recovery, priorEvidenceId: fresh.evidenceId })).results[0].status).toBe('unchanged');
      expect(parse(call('entry.ts:1-3', { ...recovery, budget: 35 }))).toEqual({ status: 'budget_exceeded' });
      const hint = parse(call('entry.ts:1-3', { ...recovery, budget: 95 }));
      expect(hint).toMatchObject({
        status: 'budget_exceeded', file: 'entry.ts', startLine: 3, endLine: 5, fallback: 'read_subrange'
      });
      expect(hint).not.toHaveProperty('source');
      expect(hint.minimumBudget).toBeGreaterThan(95);
      expect(parse(call('entry.ts:1-3', { ...recovery, budget: hint.minimumBudget })).results[0]).toEqual(fresh);
      const partial = call('entry.ts:1-3', { ...recovery, recoverSymbol: 'Position' });
      expect(parse(partial).results[0]).toMatchObject({ status: 'stale_evidence', fallback: 'relocate' });

      writeFileSync(file, "export class A {\n  resolvePosition() { return 'one'; }\n}\n"
        + "export class B {\n  resolvePosition() { return 'two'; }\n}\n");
      seedIndex([['Method', 2, 2], ['Method', 5, 5]]);
      const ambiguous = call('entry.ts:1-3', recovery);
      expect(ambiguous.isError).toBe(true);
      expect(parse(ambiguous).results[0]).toMatchObject({ status: 'stale_evidence', fallback: 'relocate' });
      expect(parse(ambiguous).results[0]).not.toHaveProperty('source');
      const exactAmbiguous = parse(call('entry.ts', { symbol: 'resolvePosition' })).results[0];
      expect(exactAmbiguous).toMatchObject({ status: 'ambiguous_symbol', fallback: 'workspace_search' });
      expect(exactAmbiguous).not.toHaveProperty('source');
    } finally {
      closeAllCbmHandles();
      if (previousCache === undefined) delete process.env.COCKPIT_CBM_CACHE_DIR;
      else process.env.COCKPIT_CBM_CACHE_DIR = previousCache;
      for (const path of [file, ready, dbPath]) {
        try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      for (const directory of [slot, cache, root]) rmdirSync(directory);
    }
  });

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

  it('returns a budgeted compact impact result without changing the underlying references', () => {
    const targets = ['workers/billing/double_entry_book.py'];
    const original = dispatchCockpitCommand(['impact', ...targets, '--json'], POLYGLOT_ROOT).impact;
    const dispatch = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommand, requireRoot: true });
    const call = (values, budget) => dispatch({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'impact', arguments: { root: POLYGLOT_ROOT, targets: values, compact: true, budget } }
    }).result;
    const complete = call(targets, 500);
    const payload = JSON.parse(complete.content[0].text);
    expect(complete.isError).toBeFalsy();
    expect(payload).toMatchObject({ status: 'ok', index: 'available', production: original.affectedProdFiles.length, omitted: 0 });
    expect(payload.results.filter(({ kind }) => kind === 'production').map(({ file }) => file))
      .toEqual(original.affectedProdFiles.map(({ file }) => file));
    expect(payload.results[0].evidence).toMatchObject({ type: 'export', line: 2 });

    const short = call(targets, 105);
    const text = short.content[0].text;
    expect(estimateTokens(text)).toBeLessThanOrEqual(105);
    expect(JSON.parse(text).omitted).toBeGreaterThan(0);
    expect(JSON.parse(call(targets, 30).content[0].text)).toEqual({ status: 'budget_exceeded' });
    const empty = call(['no_unique_impact_anchor_zqd_421'], 200);
    expect(JSON.parse(empty.content[0].text)).toMatchObject({ status: 'no_matches', results: [], omitted: 0 });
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
