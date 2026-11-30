// v2.1 Optional Zero-Vector-DB /v1/rerank Enhanced Mode tests: default-OFF, mock HTTP boost, 4s timeout fallback, offline fallback, MCP async dispatch
import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cmdLocateAsync,
  createMcpDispatcher,
  dispatchCockpitCommandAsync,
  packRerankCandidates
} from '../src/index.mjs';

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'zc-v21-rr-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function startMockRerankServer(handler) {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        handler(req, res, body);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePromise({ server, url: `http://127.0.0.1:${addr.port}/v1/rerank` });
    });
  });
}

describe('ZoomCockpit v2.1 Optional Zero-Vector-DB Reranker', () => {
  it('packs compact <=1200-char snippets and makes zero HTTP calls when rerank is default-OFF', async () => {
    const repo = makeTempRepo({
      'src/alpha.ts': 'export function syncToken(x: string) {\n  return "syncToken " + x;\n}\n',
      'src/beta.ts': 'export function syncToken(x: string) {\n  return "semantic target " + x;\n}\n'
    });
    let calls = 0;
    const { server, url } = await startMockRerankServer((_req, res, body) => {
      calls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: body.documents.map((_, index) => ({ index, relevance_score: 0.5 })) }));
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    const prevUrl = process.env.COCKPIT_RERANKER_URL;
    const prevEn = process.env.COCKPIT_RERANKER_ENABLED;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      process.env.COCKPIT_RERANKER_URL = url;
      delete process.env.COCKPIT_RERANKER_ENABLED;

      const packed = packRerankCandidates(repo, [{ file: 'src/alpha.ts' }, { file: 'src/beta.ts' }], 'syncToken', { maxChars: 1200 });
      expect(packed.documents).toHaveLength(2);
      expect(packed.documents[0].length).toBeLessThanOrEqual(1200);
      expect(packed.documents[0]).toContain('File: src/alpha.ts');

      const res = await cmdLocateAsync(repo, { query: 'syncToken', compact: true, k: 5, budget: 2000 });
      expect(res.exitCode).toBe(0);
      expect(calls).toBe(0);
      expect(JSON.parse(res.stdout).reranked).toBeUndefined();
    } finally {
      server.close();
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      if (prevUrl === undefined) delete process.env.COCKPIT_RERANKER_URL;
      else process.env.COCKPIT_RERANKER_URL = prevUrl;
      if (prevEn === undefined) delete process.env.COCKPIT_RERANKER_ENABLED;
      else process.env.COCKPIT_RERANKER_ENABLED = prevEn;
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('promotes semantically ranked candidate via /v1/rerank in CLI and MCP when explicitly enabled', async () => {
    const repo = makeTempRepo({
      'src/alpha.ts': 'export function dispatchPayment(x: string) {\n  return "dispatchPayment dispatchPayment " + x;\n}\n',
      'src/beta.ts': 'export function dispatchPayment(x: string) {\n  return "idempotent settlement ledger " + x;\n}\n'
    });
    const { server, url } = await startMockRerankServer((_req, res, body) => {
      const results = body.documents.map((doc, index) => ({
        index,
        relevance_score: doc.includes('idempotent settlement') ? 0.99 : 0.05
      }));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results }));
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    const prevUrl = process.env.COCKPIT_RERANKER_URL;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';
      process.env.COCKPIT_RERANKER_URL = url;

      const base = await dispatchCockpitCommandAsync(['locate', 'dispatchPayment', '--compact'], repo);
      expect(JSON.parse(base.stdout).results[0].file).toBe('src/alpha.ts');

      const boosted = await dispatchCockpitCommandAsync(['locate', 'dispatchPayment', '--compact', '--rerank'], repo);
      expect(boosted.exitCode).toBe(0);
      const body = JSON.parse(boosted.stdout);
      expect(body.reranked).toBe(true);
      expect(body.results[0].file).toBe('src/beta.ts');

      const mcp = createMcpDispatcher({ dispatchCommand: dispatchCockpitCommandAsync, requireRoot: true });
      const rpcReply = await mcp({
        jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: { name: 'locate', arguments: { root: repo, query: 'dispatchPayment', compact: true, rerank: true, rerankTop: 10 } }
      });
      const mcpPayload = JSON.parse(rpcReply.result.content[0].text);
      expect(mcpPayload.reranked).toBe(true);
      expect(mcpPayload.results[0].file).toBe('src/beta.ts');
    } finally {
      server.close();
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      if (prevUrl === undefined) delete process.env.COCKPIT_RERANKER_URL;
      else process.env.COCKPIT_RERANKER_URL = prevUrl;
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('silently falls back to default mode on timeout or HTTP error without failing locate', async () => {
    const repo = makeTempRepo({
      'src/alpha.ts': 'export function reconcileCache(k: string) { return "reconcileCache " + k; }\n',
      'src/beta.ts': 'export function reconcileCache(k: string) { return k; }\n'
    });
    const slow = await startMockRerankServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ results: [] }));
      }, 450);
    });
    const broken = await startMockRerankServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'overloaded' }));
    });
    const prevCbm = process.env.COCKPIT_CBM_BIN;
    try {
      process.env.COCKPIT_CBM_BIN = 'disabled';

      const timedOut = await cmdLocateAsync(repo, {
        query: 'reconcileCache',
        compact: true,
        rerank: true,
        rerankerUrl: slow.url,
        rerankTimeoutMs: 120
      });
      expect(timedOut.exitCode).toBe(0);
      const tBody = JSON.parse(timedOut.stdout);
      expect(tBody.rerankFallbackReason).toBe('timeout');
      expect(tBody.results[0].file).toBe('src/alpha.ts');

      const errRes = await cmdLocateAsync(repo, {
        query: 'reconcileCache',
        compact: true,
        rerank: true,
        rerankerUrl: broken.url
      });
      expect(errRes.exitCode).toBe(0);
      const eBody = JSON.parse(errRes.stdout);
      expect(eBody.rerankFallbackReason).toBe('http_503');
      expect(eBody.results[0].file).toBe('src/alpha.ts');
    } finally {
      slow.server.close();
      broken.server.close();
      if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
      else process.env.COCKPIT_CBM_BIN = prevCbm;
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
