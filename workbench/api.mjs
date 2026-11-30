// REST API handlers for the :3000 ZoomCockpit Live Diagnostic & Benchmark Workbench
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeImpactRadar,
  buildFileSkeleton,
  buildPrecisionContextPack,
  checkLocalModelsStatus,
  CK_SKIP_DIRS,
  cmdBrief,
  cmdImpact,
  cmdLocateAsync,
  cmdZoom,
  getCbmGraphSummary,
  isRankSourceFile,
  resolveCbmBinary
} from '../src/index.mjs';
import { walk } from '../src/shared/fs-walk.mjs';
import { runBenchmarkSuite } from '../bench/nav-eval.mjs';
import { evaluateSkeletonCorpus } from '../bench/skeleton-eval.mjs';

const WORKBENCH_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(WORKBENCH_DIR, '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');
const PKG_VERSION = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version;

const WORKSPACES = [
  {
    id: 'polyglot-shop',
    label: 'polyglot-shop (TS · Python · Go Fixture)',
    root: POLYGLOT_ROOT,
    defaultFile: 'services/checkout/order-orchestrator.ts',
    presets: [
      {
        label: 'Direct Lexical: VAT Voucher',
        query: 'VIP20 voucher rebateCents VAT tax rounding calculation',
        intent: 'auto',
        note: 'Direct lexical match on pricing-rules.ts'
      },
      {
        label: 'Zero-Overlap Graph: Outbox Collaborator',
        query: 'flushReceiptNotifications SMTP sent notifications',
        intent: 'auto',
        note: 'Zero keyword overlap with outbox-relay.ts; discovered via drainUndispatchedBatch CALLS edge'
      },
      {
        label: 'Zero-Overlap Graph: Double-Entry Ledger',
        query: 'execute_partial_refund contra_refund reversal',
        intent: 'auto',
        note: 'Zero keyword overlap with double_entry_book.py; discovered via post_balanced_legs CALLS edge'
      },
      {
        label: 'Stacktrace Signal: Gateway 401',
        query: 'Error: Unauthorized\n    at verifyBearerEnvelope (services/gateway/token-envelope.ts:14:9)\n    at handleGatewayRequest (services/gateway/http-router.ts:9:18)',
        intent: 'auto',
        note: 'Multi-language stacktrace frame extraction + RRF structured path channel'
      }
    ]
  },
  {
    id: 'zoom-cockpit',
    label: 'zoom-cockpit (Self-Hosted Engine v3.0)',
    root: REPO_ROOT,
    defaultFile: 'src/core/cbm-rank.mjs',
    presets: [
      {
        label: 'Symbol-Level IDF-PPR & RRF',
        query: 'rankCandidatesRrf runCsrSymbolPpr Cormack Reciprocal Rank Fusion',
        intent: 'auto',
        note: 'Locates heterogeneous CSR PageRank and unweighted RRF(k=60) implementation'
      },
      {
        label: 'BLUiR 4-Field SQLite FTS5 & RM3',
        query: 'querySqliteFtsChunks extractRm3FeedbackTerms buildSinglePassBluirFields',
        intent: 'auto',
        note: 'Locates single-pass BLUiR 4-field BM25+ & RM3 PRF indexer'
      },
      {
        label: 'Local Offline Multilingual ONNX Engine',
        query: 'searchRepoStaticSemantic rerankCandidatesLocal provisionLocalModels',
        intent: 'auto',
        note: 'Locates 100% local offline static embedding + INT8 cross-encoder reranker'
      }
    ]
  }
];

const EXTERNAL_BENCHMARK_LEDGER = {
  baselineVersion: 'v2.1.0 (3,953-task empirical baseline across 8 benchmarks)',
  upgradedVersion: `v${PKG_VERSION} (ready for local full-dataset verification — see evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md)`,
  suites: [
    {
      name: 'SWE-bench Lite (czlll / LocAgent GT, n = 274)',
      protocol: 'Zero-model file & function localization (`locate --compact --k 10 --budget 4000`)',
      zcV20: { r1: '34.7%', r3: '53.3%', r5: '58.0%', r10: '68.3%' },
      bm25Split: { r1: '37.6%', r3: '55.8%', r5: '62.0%', r10: '69.3%' },
      offlineRrfSim: { r1: '38.7%', r3: '61.3%', r5: '69.7%', r10: '75.2%' },
      v21Mechanism: 'Replaces 64KB cap + file-level hub PPR with 512KB SQLite FTS5 MaxP + Symbol-Level Max-Node IDF-PPR + Unweighted RRF(k=60) + rankRepositoryFunctions'
    },
    {
      name: 'Multi-SWE-bench Derived (9 Languages, n = 281)',
      protocol: 'Cross-language non-test patch files across Go, C++, Python, JS, Java, Rust, TS, C, Kotlin',
      zcV20: { r1: '24.2%', r3: '40.9%', r5: '47.7%', r10: '61.6%' },
      bm25Split: { r1: '17.6%', r3: '—', r5: '40.5%', r10: '49.8%' },
      offlineRrfSim: { r1: '+6.6pp vs BM25', r3: '—', r5: '+7.2pp vs BM25', r10: '+11.8pp vs BM25' },
      v21Mechanism: 'Adds multi-language JVM/Kotlin/Go/Rust/C++ stacktrace package-to-path reconstruction and FILE_CHANGES_WITH co-change edges'
    },
    {
      name: 'Polyglot Zero-Overlap Suite (TS / Py / Go, n = 24)',
      protocol: '12 direct lexical + 12 strict zero-keyword-overlap 1-hop dependency tasks',
      zcV20: { r1: '50.0%', r3: '70.8%', r5: '91.7%', r10: '100.0%' },
      bm25Split: { r1: '45.8%', r3: '54.2%', r5: '66.7%', r10: '66.7%' },
      offlineRrfSim: { r1: '50.0% (v2.1)', r3: '70.8% (v2.1)', r5: '95.8% (v2.1)', r10: '100.0% (v2.1)' },
      v21Mechanism: 'Verified: Lexical R@1 = 100.0%, Hidden Zero-Overlap R@5 = 91.7% (+8.4pp over v2.0), All R@5 = 95.8% with zero magic weights'
    }
  ]
};

function resolveWorkspace(id) {
  return WORKSPACES.find((w) => w.id === id) || WORKSPACES[0];
}

function listWorkspaceFiles(rootDir, limit = 160) {
  const out = [];
  for (const abs of walk(rootDir, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(rootDir, abs).split(sep).join('/');
    if (isRankSourceFile(rel)) out.push(rel);
    if (out.length >= limit) break;
  }
  return out.sort();
}

function sanitizeRelFile(rootDir, rawTarget) {
  const clean = String(rawTarget || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean) return null;
  const colonIdx = clean.indexOf(':');
  const filePart = colonIdx >= 0 ? clean.slice(0, colonIdx) : clean;
  const rangePart = colonIdx >= 0 ? clean.slice(colonIdx + 1) : '';
  const abs = resolve(rootDir, filePart);
  const rel = relative(rootDir, abs).split(sep).join('/');
  if (!rel || rel.startsWith('..') || !existsSync(abs)) return null;
  return { rel, abs, rangePart };
}

export async function handleApiRequest(method, pathname, searchParams, bodyObj) {
  if (method === 'GET' && pathname === '/api/workspaces') {
    const cbmBin = resolveCbmBinary(REPO_ROOT);
    const localModels = checkLocalModelsStatus();
    return {
      status: 200,
      body: {
        version: PKG_VERSION,
        cbmAvailable: Boolean(cbmBin),
        localModelsReady: localModels.ready,
        workspaces: WORKSPACES.map((w) => {
          const files = listWorkspaceFiles(w.root, 200);
          const summary = getCbmGraphSummary(w.root);
          return {
            id: w.id,
            label: w.label,
            defaultFile: w.defaultFile,
            presets: w.presets,
            sourceFileCount: files.length,
            sampleFiles: files.slice(0, 80),
            cbmSummary: summary
          };
        }),
        externalLedger: EXTERNAL_BENCHMARK_LEDGER
      }
    };
  }

  if (method === 'GET' && pathname === '/api/brief') {
    const ws = resolveWorkspace(searchParams.get('workspace'));
    const focus = (searchParams.get('focus') || '').trim();
    const budget = Math.min(8000, Math.max(400, Number(searchParams.get('budget')) || 3200));
    const jsonRes = cmdBrief(ws.root, { json: !focus, focus: focus || undefined, budget });
    const mdRes = focus ? jsonRes : cmdBrief(ws.root, { budget });
    let summary = null;
    if (!focus && jsonRes.exitCode === 0 && jsonRes.stdout) {
      try { summary = JSON.parse(jsonRes.stdout); } catch { summary = null; }
    }
    return {
      status: 200,
      body: {
        workspace: ws.id,
        focus: focus || null,
        summary,
        markdown: mdRes.stdout || mdRes.stderr || ''
      }
    };
  }

  if (method === 'POST' && pathname === '/api/locate') {
    const ws = resolveWorkspace(bodyObj?.workspace);
    const query = String(bodyObj?.query || '').trim();
    if (!query) {
      return { status: 400, body: { error: 'Query is required. Enter a symbol, symptom, or stacktrace.' } };
    }
    const k = Math.min(25, Math.max(1, Number(bodyObj?.k) || 10));
    const budget = Math.min(12000, Math.max(400, Number(bodyObj?.budget) || 4000));
    const intent = String(bodyObj?.intent || 'auto');
    const includeTests = Boolean(bodyObj?.includeTests);
    const excludeSeen = Array.isArray(bodyObj?.excludeSeen) ? bodyObj.excludeSeen.map(String) : [];
    const changed = Array.isArray(bodyObj?.changed) ? bodyObj.changed.map(String).filter(Boolean) : [];
    const rerank = typeof bodyObj?.rerank === 'boolean' ? bodyObj.rerank : undefined;

    const res = await cmdLocateAsync(ws.root, {
      query,
      k,
      budget,
      intent,
      includeTests,
      excludeSeen: excludeSeen.length > 0 ? excludeSeen : undefined,
      changed: changed.length > 0 ? changed : undefined,
      rerank,
      compact: true,
      withSymbols: true,
      diagnostics: true
    });

    let compactPayload = null;
    if (res.stdout) {
      try { compactPayload = JSON.parse(res.stdout); } catch { compactPayload = null; }
    }
    return {
      status: 200,
      body: {
        workspace: ws.id,
        exitCode: res.exitCode,
        query,
        compact: compactPayload,
        diagnostics: res.diagnostics || null,
        stderr: res.stderr || null
      }
    };
  }

  if (method === 'POST' && pathname === '/api/zoom') {
    const ws = resolveWorkspace(bodyObj?.workspace);
    const parsed = sanitizeRelFile(ws.root, bodyObj?.target);
    if (!parsed) {
      return { status: 400, body: { error: 'Select a valid repository file inside the active workspace.' } };
    }
    const raw = readFileSync(parsed.abs, 'utf8');
    const allLines = raw.split(/\r?\n/);
    const totalLines = allLines.length;
    let startLine = Number(bodyObj?.startLine) || 1;
    let endLine = Number(bodyObj?.endLine) || Math.min(totalLines, startLine + 79);
    if (parsed.rangePart && /^\d+-\d+$/.test(parsed.rangePart)) {
      const [s, e] = parsed.rangePart.split('-').map(Number);
      startLine = s;
      endLine = e;
    }
    startLine = Math.max(1, Math.min(totalLines, startLine));
    endLine = Math.max(startLine, Math.min(totalLines, Math.min(startLine + 140, endLine)));

    const skel = buildFileSkeleton(ws.root, parsed.rel, { maxTokens: 320 });
    const fallbackPack = !skel
      ? buildPrecisionContextPack(ws.root, '', [{ file: parsed.rel }], { tokenBudget: 800, maxPrimaryFiles: 1, maxCompanionFiles: 0 })
      : null;
    const skelText = skel?.text || fallbackPack?.text || '';
    const skelTok = skel?.skeletonTokens || fallbackPack?.tokens || 0;
    const sliceLines = [];
    for (let ln = startLine; ln <= endLine; ln++) {
      sliceLines.push({ line: ln, code: allLines[ln - 1] ?? '' });
    }
    const graphZoom = cmdZoom(ws.root, { targets: [parsed.rel], budget: 1800 });

    return {
      status: 200,
      body: {
        workspace: ws.id,
        file: parsed.rel,
        totalLines,
        startLine,
        endLine,
        skeleton: skelText,
        skeletonTokens: skelTok,
        slice: sliceLines,
        graphView: graphZoom.stdout || ''
      }
    };
  }

  if (method === 'POST' && pathname === '/api/impact') {
    const ws = resolveWorkspace(bodyObj?.workspace);
    const parsed = sanitizeRelFile(ws.root, bodyObj?.target || ws.defaultFile);
    if (!parsed) {
      return { status: 400, body: { error: 'Provide a valid repository-relative file path to analyze.' } };
    }
    const radar = analyzeImpactRadar(ws.root, [parsed.rel], { includeTestCalls: true });
    const cliOut = cmdImpact(ws.root, { targets: [parsed.rel], json: false, budget: 3000 });
    return {
      status: 200,
      body: {
        workspace: ws.id,
        target: parsed.rel,
        exitCode: radar.exitCode,
        affectedProdFiles: radar.affectedProdFiles || [],
        affectedTests: radar.affectedTests || [],
        multiHopTests: radar.multiHopTests || [],
        transitiveTests: radar.transitiveTests || [],
        suggestedCommands: radar.suggestedCommands || [],
        formattedReport: cliOut.stdout || cliOut.stderr || ''
      }
    };
  }

  if (method === 'POST' && pathname === '/api/bench') {
    const nav = runBenchmarkSuite({ suite: 'polyglot', k: 10 });
    if (nav.error) {
      return { status: 503, body: { error: nav.message } };
    }
    const skelPoly = evaluateSkeletonCorpus(POLYGLOT_ROOT, 'polyglot-shop (.ts / .py / .go)');
    const skelSelf = evaluateSkeletonCorpus(REPO_ROOT, 'zoom-cockpit (ESM .mjs)');
    return {
      status: 200,
      body: {
        ranAt: new Date().toISOString(),
        navigation: nav,
        skeleton: [skelSelf, skelPoly],
        externalLedger: EXTERNAL_BENCHMARK_LEDGER
      }
    };
  }

  return { status: 404, body: { error: `Unknown API route: ${method} ${pathname}` } };
}
