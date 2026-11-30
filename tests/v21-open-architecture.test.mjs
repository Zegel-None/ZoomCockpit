// v2.1 Open-Architecture Retrieval & Diagnostics Vitest Suite
// Verifies: (1) Giant-hub dilution immunity via Max-Node Symbol-PPR, (2) Query-aware deep method localization (Func@5),
// (3) Portable Linux CBM binary asset mapping, and (4) Structured RRF channel diagnostics for the Workbench.
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cmdLocate } from '../src/cockpit/cockpit-locate.mjs';
import { rankCandidatesRrf, rankFileSymbols, rankRepositoryFunctions } from '../src/core/cbm-rank.mjs';
import { resolveCbmReleaseAsset } from '../src/setup-cbm.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'zc-v21-arch-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('ZoomCockpit v2.1 Open-Architecture Upgrades', () => {
  it('resolves portable static-musl Linux archives in setup-cbm to avoid glibc runtime mismatches', () => {
    const linuxX64 = resolveCbmReleaseAsset('linux', 'x64');
    const linuxArm64 = resolveCbmReleaseAsset('linux', 'arm64');
    const winX64 = resolveCbmReleaseAsset('win32', 'x64');
    expect(linuxX64).toEqual({ asset: 'codebase-memory-mcp-linux-amd64-portable.tar.gz', exe: 'codebase-memory-mcp' });
    expect(linuxArm64).toEqual({ asset: 'codebase-memory-mcp-linux-arm64-portable.tar.gz', exe: 'codebase-memory-mcp' });
    expect(winX64).toEqual({ asset: 'codebase-memory-mcp-windows-amd64.zip', exe: 'codebase-memory-mcp.exe' });
  });

  it('prevents giant 50-symbol utility hub files from drowning focused 1-hop collaborators via Max-Node Symbol-PPR', () => {
    // Heterogeneous CSR graph: 3 files [0: caller.ts, 1: target-collab.ts, 2: giant-utils.ts]
    // caller.ts calls target-collab.ts:specificGate (specific df=1) and giant-utils.ts:log1..log20
    const totalFiles = 3;
    const symNodes = [
      { id: 100, fileIdx: 0, file: 'src/caller.ts', name: 'entryFlow', lowerName: 'entryflow', label: 'Function', qn: 'entryFlow', startLine: 1, endLine: 20 },
      { id: 101, fileIdx: 1, file: 'src/target-collab.ts', name: 'specificGate', lowerName: 'specificgate', label: 'Function', qn: 'specificGate', startLine: 1, endLine: 15 },
      ...Array.from({ length: 40 }, (_, i) => ({
        id: 200 + i,
        fileIdx: 2,
        file: 'src/giant-utils.ts',
        name: `utilHelper${i}`,
        lowerName: `utilhelper${i}`,
        label: 'Function',
        qn: `utilHelper${i}`,
        startLine: i * 5 + 1,
        endLine: i * 5 + 4
      }))
    ];
    const fileSymbols = [
      [0],
      [1],
      Array.from({ length: 40 }, (_, i) => 2 + i)
    ];
    const totalNodes = totalFiles + symNodes.length;
    const rows = Array.from({ length: totalNodes }, () => new Map());
    const link = (u, v, w) => {
      rows[u].set(v, (rows[u].get(v) || 0) + w);
      rows[v].set(u, (rows[v].get(u) || 0) + w);
    };
    // High-IDF edge from entryFlow (node 3) to specificGate (node 4)
    link(3, 4, Math.log(1 + 3 / 2) * 2.0);
    // Low-IDF edges scattered across 10 different helpers in giant-utils.ts
    for (let i = 0; i < 10; i++) {
      link(3, 5 + i, Math.log(1 + 3 / 3) * 0.25);
    }

    const rowPtr = new Int32Array(totalNodes + 1);
    const cols = [];
    const vals = [];
    for (let u = 0; u < totalNodes; u++) {
      let sum = 0;
      for (const w of rows[u].values()) sum += w;
      for (const [v, w] of rows[u].entries()) {
        if (sum > 0 && w > 0) {
          cols.push(v);
          vals.push(w / sum);
        }
      }
      rowPtr[u + 1] = cols.length;
    }

    const graph = {
      files: ['src/caller.ts', 'src/target-collab.ts', 'src/giant-utils.ts'],
      idx: new Map([['src/caller.ts', 0], ['src/target-collab.ts', 1], ['src/giant-utils.ts', 2]]),
      out: [new Map(), new Map(), new Map()],
      viaSources: new Map(),
      symGraph: {
        totalFiles,
        symNodes,
        fileSymbols,
        csr: {
          n: totalNodes,
          rowPtr,
          colIdx: Int32Array.from(cols),
          val: Float64Array.from(vals),
          selfRetain: new Float64Array(totalNodes)
        }
      }
    };

    const res = rankCandidatesRrf(graph, {
      lexicalRanked: [{ file: 'src/caller.ts', score: 1, rawScore: 5, seen: false }],
      k: 3
    });
    expect(res.topSlice[0].file).toBe('src/caller.ts');
    expect(res.topSlice[1].file).toBe('src/target-collab.ts');

    // Also verify external callers constructing minimal CSR without selfRetain do not throw
    const minimalGraph = {
      ...graph,
      symGraph: {
        ...graph.symGraph,
        csr: { n: totalNodes, rowPtr, colIdx: Int32Array.from(cols), val: Float64Array.from(vals) }
      }
    };
    const minimalRes = rankCandidatesRrf(minimalGraph, {
      lexicalRanked: [{ file: 'src/caller.ts', score: 1, rawScore: 5, seen: false }],
      k: 3
    });
    expect(minimalRes.topSlice[1].file).toBe('src/target-collab.ts');
  });

  it('locates deep line-200 query-relevant methods over top-of-file helpers via SQLite FTS5 symbol chunks', () => {
    const padding = Array.from({ length: 30 }, (_, i) => `export function topBoilerplate${i}(x: number) { return x + ${i}; }\n`).join('\n');
    const deepMethod = [
      'export class InvoiceReconciler {',
      '  public validateHeader(id: string) { return Boolean(id); }',
      '  public recalculateWithholdingTaxRounding(subtotalCents: number, treatyBps: number) {',
      '    const rawWithholding = (subtotalCents * treatyBps) / 10000;',
      '    return Math.round(rawWithholding);',
      '  }',
      '}'
    ].join('\n');
    const repo = makeTempRepo({
      'src/billing/reconciler.ts': `${padding}\n${deepMethod}\n`
    });
    try {
      const syms = rankFileSymbols(
        repo,
        'src/billing/reconciler.ts',
        'recalculateWithholdingTaxRounding treatyBps rawWithholding',
        { handle: null, limit: 3 }
      );
      expect(syms.length).toBeGreaterThan(0);
      expect(syms[0].name).toBe('recalculateWithholdingTaxRounding');
      expect(syms[0].label).toBe('Method');
      expect(syms[0].startLine).toBeGreaterThan(30);

      const repoFuncs = rankRepositoryFunctions(
        repo,
        'recalculateWithholdingTaxRounding treatyBps',
        ['src/billing/reconciler.ts'],
        { handle: null, limit: 5 }
      );
      expect(repoFuncs[0]).toBe('src/billing/reconciler.ts:InvoiceReconciler.recalculateWithholdingTaxRounding');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('exposes structured RRF channel diagnostics and query-aware topSymbols in cmdLocate', () => {
    const res = cmdLocate(POLYGLOT_ROOT, {
      query: 'VIP20 voucher rebateCents VAT tax rounding',
      k: 5,
      compact: true,
      withSymbols: true,
      diagnostics: true
    });
    expect(res.exitCode).toBe(0);
    expect(res.diagnostics).toBeDefined();
    expect(res.diagnostics.candidates[0].file).toBe('services/checkout/pricing-rules.ts');
    expect(res.diagnostics.candidates[0].channels.ftsRank).toBe(1);
    expect(res.diagnostics.candidates[0].topSymbols.length).toBeGreaterThan(0);
  });
});
