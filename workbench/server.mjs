#!/usr/bin/env node
// Zero-dependency HTTP server for the :3000 ZoomCockpit Diagnostic & Benchmark Workbench
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './api.mjs';

const WORKBENCH_DIR = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(WORKBENCH_DIR, 'ui');
const ROOT_ICON = resolve(WORKBENCH_DIR, '..', 'icon.svg');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function readRequestJson(req, maxBytes = 262144) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        rejectPromise(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolvePromise({});
        return;
      }
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        rejectPromise(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', rejectPromise);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost:3000'}`);
    const { pathname, searchParams } = url;

    if (pathname === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname.startsWith('/api/')) {
      const bodyObj = req.method === 'POST' ? await readRequestJson(req) : {};
      const out = await handleApiRequest(req.method || 'GET', pathname, searchParams, bodyObj);
      sendJson(res, out.status, out.body);
      return;
    }

    if ((pathname === '/icon.svg' || pathname === '/favicon.svg') && existsSync(ROOT_ICON)) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
      res.end(readFileSync(ROOT_ICON));
      return;
    }

    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    const relAsset = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = resolve(UI_DIR, relAsset);
    if (candidate.startsWith(UI_DIR) && existsSync(candidate) && statSync(candidate).isFile()) {
      const ext = extname(candidate).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(readFileSync(candidate));
      return;
    }

    // SPA fallback to index.html for top-level navigation routes
    const indexHtml = join(UI_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(readFileSync(indexHtml));
  } catch (err) {
    sendJson(res, 500, { error: String(err?.message || err || 'Internal server error') });
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`ZoomCockpit Diagnostic Workbench listening on http://${HOST}:${PORT}\n`);
});
