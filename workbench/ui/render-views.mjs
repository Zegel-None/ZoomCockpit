// Renders Zoom-0 Repo Brief, Impact Radar, and Benchmark Lab views
import { appState, escapeHtml, getActiveWorkspace } from './state.mjs';

export function renderBriefView() {
  const data = appState.briefData;
  const summary = data?.summary;
  const cbm = summary?.cbmGraph;

  return `
    <div class="p-6 max-w-6xl space-y-6">
      <div class="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 class="text-xl font-bold text-slate-900">Zoom-0 Repository Brief &amp; Focus Map</h1>
          <p class="mt-1 text-sm text-slate-600">
            Token-budgeted architectural overview and personalized Kneedle hub neighborhood for post-compaction onboarding.
          </p>
        </div>

        <form id="brief-focus-form" class="flex items-center gap-2 w-full md:w-auto">
          <label for="brief-focus-input" class="sr-only">Focus file or task</label>
          <input
            id="brief-focus-input"
            type="text"
            value="${escapeHtml(appState.briefFocus)}"
            placeholder="Optional focus file or task query…"
            class="w-full md:w-72 rounded-md border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600"
          />
          <button type="submit" class="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer">
            ${appState.briefLoading ? 'Rendering…' : 'Apply Focus'}
          </button>
          ${appState.briefFocus ? `
            <button type="button" id="brief-reset-btn" class="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer">
              Reset
            </button>
          ` : ''}
        </form>
      </div>

      ${summary ? `
        <div class="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 rounded-md divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div class="p-4">
            <div class="text-xs text-slate-500">Indexed Modules</div>
            <div class="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">${summary.moduleCount ?? 0}</div>
          </div>
          <div class="p-4">
            <div class="text-xs text-slate-500">Subsystem Domains</div>
            <div class="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">${summary.domains ?? 0}</div>
          </div>
          <div class="p-4">
            <div class="text-xs text-slate-500">AST Graph Nodes</div>
            <div class="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">${cbm?.available ? cbm.totalNodes : 'Fallback'}</div>
          </div>
          <div class="p-4">
            <div class="text-xs text-slate-500">Cross-File Edges</div>
            <div class="mt-1 text-xl font-bold text-slate-900 font-mono tabular-nums">${cbm?.available ? cbm.totalEdges : '—'}</div>
          </div>
        </div>
      ` : ''}

      ${appState.briefLoading ? `
        <div class="space-y-2.5">
          <div class="h-5 w-64 bg-slate-100 rounded animate-pulse"></div>
          <div class="h-48 w-full bg-slate-100 rounded animate-pulse"></div>
        </div>
      ` : `
        <pre class="text-xs font-mono leading-relaxed text-slate-800 whitespace-pre-wrap p-5 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto">${escapeHtml(data?.markdown || 'Select a workspace to inspect its Zoom-0 brief.')}</pre>
      `}
    </div>
  `;
}

export function renderImpactView() {
  const ws = getActiveWorkspace();
  const sampleFiles = ws?.sampleFiles || [];
  const data = appState.impactData;

  return `
    <div class="p-6 max-w-6xl space-y-6">
      <div class="border-b border-slate-200 pb-5">
        <h1 class="text-xl font-bold text-slate-900">Multi-Hop Impact Radar</h1>
        <p class="mt-1 text-sm text-slate-600">
          Inspect downstream production callers, ≤3-hop reverse-import regression tests, and suggested runner commands before modifying shared interfaces.
        </p>

        <form id="impact-form" class="mt-4 flex flex-col sm:flex-row gap-2.5">
          <div class="flex-1 flex flex-col sm:flex-row gap-2">
            <label for="impact-target-input" class="sr-only">Target module path</label>
            <input
              id="impact-target-input"
              type="text"
              value="${escapeHtml(appState.impactTarget || ws?.defaultFile || '')}"
              placeholder="Repository-relative file path (e.g. services/checkout/pricing-rules.ts)"
              class="flex-1 rounded-md border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600"
            />
            <label for="impact-quick-select" class="sr-only">Quick pick workspace file</label>
            <select id="impact-quick-select" class="sm:w-64 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-700">
              <option value="">Quick-pick module…</option>
              ${sampleFiles.map((f) => `<option value="${escapeHtml(f)}" ${f === appState.impactTarget ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')}
            </select>
          </div>
          <button type="submit" class="px-5 py-2 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer">
            ${appState.impactLoading ? 'Analyzing…' : 'Analyze Blast Radius'}
          </button>
        </form>
      </div>

      ${appState.impactError ? `
        <div role="alert" class="p-4 border border-red-200 bg-red-50/60 rounded-md text-sm text-red-700">
          ${escapeHtml(appState.impactError)}
        </div>
      ` : ''}

      ${appState.impactLoading ? `
        <div class="space-y-3">
          <div class="h-20 w-full bg-slate-100 rounded animate-pulse"></div>
          <div class="h-40 w-full bg-slate-100 rounded animate-pulse"></div>
        </div>
      ` : data ? `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div class="border border-slate-200 rounded-md p-5">
            <h2 class="text-sm font-semibold text-slate-900 mb-3">
              Downstream Production Callers (${data.affectedProdFiles.length})
            </h2>
            ${data.affectedProdFiles.length === 0 ? `
              <p class="text-xs text-slate-500">No inbound cross-file callers detected for <span class="font-mono">${escapeHtml(data.target)}</span>.</p>
            ` : `
              <ul class="divide-y divide-slate-200 text-xs font-mono">
                ${data.affectedProdFiles.map((p) => `
                  <li class="py-2 flex items-center justify-between gap-2">
                    <button type="button" data-impact-open-locate="${escapeHtml(p.file)}" class="text-left text-blue-700 hover:underline truncate cursor-pointer">
                      ${escapeHtml(p.file)}
                    </button>
                    <span class="text-slate-500 shrink-0">${escapeHtml((p.symbols || []).slice(0, 2).join(', ') || 'IMPORTS')}</span>
                  </li>
                `).join('')}
              </ul>
            `}
          </div>

          <div class="border border-slate-200 rounded-md p-5">
            <h2 class="text-sm font-semibold text-slate-900 mb-3">
              Affected &amp; Multi-Hop Test Suites (${data.affectedTests.length + data.multiHopTests.length + data.transitiveTests.length})
            </h2>
            ${(data.affectedTests.length + data.multiHopTests.length + data.transitiveTests.length) === 0 ? `
              <p class="text-xs text-slate-500">No direct or ≤3-hop test files reference this module in the current workspace.</p>
            ` : `
              <ul class="divide-y divide-slate-200 text-xs font-mono">
                ${[...data.affectedTests, ...data.multiHopTests, ...data.transitiveTests].slice(0, 12).map((t) => `
                  <li class="py-2 flex items-center justify-between gap-2">
                    <span class="text-slate-900 truncate">${escapeHtml(t.file)}</span>
                    <span class="text-slate-500 shrink-0">${t.hops ? `${t.hops}-hop` : 'direct'}</span>
                  </li>
                `).join('')}
              </ul>
            `}
            ${data.suggestedCommands?.length ? `
              <div class="mt-4 pt-3 border-t border-slate-200">
                <div class="text-xs font-semibold text-slate-700 mb-1.5">Suggested Verification Command</div>
                <code class="block text-xs font-mono bg-slate-50 border border-slate-200 rounded p-2.5 text-slate-800 overflow-x-auto">${escapeHtml(data.suggestedCommands[0])}</code>
              </div>
            ` : ''}
          </div>
        </div>

        <div>
          <h2 class="text-xs font-semibold text-slate-700 mb-2">CLI / MCP Impact Report</h2>
          <pre class="text-xs font-mono leading-relaxed text-slate-800 whitespace-pre-wrap p-4 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto">${escapeHtml(data.formattedReport)}</pre>
        </div>
      ` : ''}
    </div>
  `;
}

function renderLivePolyglotTable(live) {
  if (!live?.navigation?.results) return '';
  const nav = live.navigation;
  const pct = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`;
  const splits = ['lexical', 'hidden', 'all'];

  return `
    <div class="space-y-6">
      ${splits.map((sp) => {
        const methods = Object.entries(nav.results);
        return `
          <div class="border border-slate-200 rounded-md overflow-hidden">
            <div class="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold text-slate-900">
                Live Polyglot Split: <span class="font-mono">${escapeHtml(sp)}</span> (n = ${nav.counts?.[sp] ?? 0})
              </h3>
              ${sp === 'hidden' && nav.hiddenOverlapAudit ? `
                <span class="text-xs text-slate-500 font-mono tabular-nums">
                  Zero raw keyword overlap verified: ${nav.hiddenOverlapAudit.strictZeroOverlap}/${nav.hiddenOverlapAudit.total}
                </span>
              ` : ''}
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead>
                  <tr class="border-b border-slate-200 text-slate-600 font-semibold">
                    <th class="py-2.5 px-4">Method</th>
                    <th class="py-2.5 px-3 text-right">R@1</th>
                    <th class="py-2.5 px-3 text-right">R@3</th>
                    <th class="py-2.5 px-3 text-right">R@5</th>
                    <th class="py-2.5 px-3 text-right">R@10</th>
                    <th class="py-2.5 px-3 text-right">MRR</th>
                    <th class="py-2.5 px-3 text-right">Avg Tokens</th>
                    <th class="py-2.5 px-4 text-right">Avg Latency</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200 font-mono tabular-nums">
                  ${methods.map(([mName, spMap]) => {
                    const m = spMap[sp];
                    const isOurs = mName === 'zoom-locate';
                    return `
                      <tr class="${isOurs ? 'bg-blue-50/40 font-semibold text-slate-900' : 'text-slate-700'}">
                        <td class="py-2.5 px-4">${escapeHtml(mName)}</td>
                        <td class="py-2.5 px-3 text-right">${pct(m.recallAt1)}</td>
                        <td class="py-2.5 px-3 text-right">${pct(m.recallAt3)}</td>
                        <td class="py-2.5 px-3 text-right">${pct(m.recallAt5)}</td>
                        <td class="py-2.5 px-3 text-right">${pct(m.recallAt10)}</td>
                        <td class="py-2.5 px-3 text-right">${Number(m.mrr).toFixed(3)}</td>
                        <td class="py-2.5 px-3 text-right">${Number(m.avgTokens).toFixed(1)}</td>
                        <td class="py-2.5 px-4 text-right">${Number(m.avgMs).toFixed(2)} ms</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }).join('')}

      <div class="border border-slate-200 rounded-md overflow-hidden">
        <div class="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
          <h3 class="text-xs font-semibold text-slate-900">Zoom-2 AST Skeleton Compression &amp; Exported Signature Retention</h3>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-slate-200 text-slate-600 font-semibold">
                <th class="py-2.5 px-4">Corpus</th>
                <th class="py-2.5 px-3 text-right">Files</th>
                <th class="py-2.5 px-3 text-right">Full Read Tokens</th>
                <th class="py-2.5 px-3 text-right">Skeleton Tokens</th>
                <th class="py-2.5 px-3 text-right">Token Savings</th>
                <th class="py-2.5 px-4 text-right">Export Retention</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200 font-mono tabular-nums text-slate-800">
              ${(live.skeleton || []).map((c) => `
                <tr>
                  <td class="py-2.5 px-4 font-sans font-medium">${escapeHtml(c.label)}</td>
                  <td class="py-2.5 px-3 text-right">${c.filesEvaluated}</td>
                  <td class="py-2.5 px-3 text-right">${Number(c.totalRawTokens).toLocaleString()}</td>
                  <td class="py-2.5 px-3 text-right">${Number(c.totalSkeletonTokens).toLocaleString()}</td>
                  <td class="py-2.5 px-3 text-right font-semibold text-emerald-700">-${c.tokenReductionPct}%</td>
                  <td class="py-2.5 px-4 text-right font-semibold">${c.exportedSymbolRetentionPct}% (${c.exportedSymbolsChecked}/${c.exportedSymbolsChecked})</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

export function renderBenchView() {
  const ledger = appState.externalLedger;
  const suites = ledger?.suites || [];

  return `
    <div class="p-6 max-w-6xl space-y-8">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 class="text-xl font-bold text-slate-900">Benchmark Lab &amp; Evidence Ledger</h1>
          <p class="mt-1 text-sm text-slate-600">
            Transparent four-baseline evaluation (<span class="font-mono">grep-raw</span>, <span class="font-mono">grep-bm25</span>, <span class="font-mono">cbm-fts</span>, <span class="font-mono">zoom-locate</span>) and local workstation reproduction ledger.
          </p>
        </div>

        <button
          type="button"
          id="run-live-bench-btn"
          class="px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >${appState.benchLoading ? 'Running Evaluation…' : 'Run Live Polyglot Eval'}</button>
      </div>

      ${appState.benchError ? `
        <div role="alert" class="p-4 border border-red-200 bg-red-50/60 rounded-md text-sm text-red-700">
          ${escapeHtml(appState.benchError)}
        </div>
      ` : ''}

      ${appState.benchLoading ? `
        <div class="space-y-3">
          <div class="h-32 w-full bg-slate-100 rounded animate-pulse"></div>
          <div class="h-32 w-full bg-slate-100 rounded animate-pulse"></div>
        </div>
      ` : appState.benchLiveResult ? renderLivePolyglotTable(appState.benchLiveResult) : `
        <div class="p-5 border border-slate-200 rounded-md bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">On-Demand Polyglot &amp; Skeleton Suite</h2>
            <p class="mt-1 text-xs text-slate-600">
              Evaluates 24 queries (12 lexical + 12 strict zero-keyword-overlap hidden dependency tasks) and AST skeleton export fidelity on demand.
            </p>
          </div>
          <button type="button" data-trigger-bench="1" class="px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer">
            Execute Now
          </button>
        </div>
      `}

      <!-- Authoritative External Benchmark Ledger -->
      <div class="space-y-4">
        <div>
          <h2 class="text-base font-bold text-slate-900">External Benchmark Ledger &amp; v2.1 Open-Architecture Upgrades</h2>
          <p class="mt-1 text-xs text-slate-600">
            Full 274-task SWE-bench Lite and 9-language Multi-SWE-bench datasets run locally via <span class="font-mono">evidence/HANDOFF-v2.1-LOCAL-BENCH.md</span>.
          </p>
        </div>

        <div class="border border-slate-200 rounded-md overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-slate-200 bg-slate-50/70 text-slate-600 font-semibold">
                <th class="py-3 px-4">Benchmark Suite</th>
                <th class="py-3 px-3 text-right whitespace-nowrap">v2.0 File@1 / @5 / @10</th>
                <th class="py-3 px-3 text-right whitespace-nowrap">Split-ID BM25 @1 / @5 / @10</th>
                <th class="py-3 px-3 text-right whitespace-nowrap">RRF Target / v2.1</th>
                <th class="py-3 px-4">v2.1 Architectural Mechanism</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              ${suites.map((s) => `
                <tr class="align-top">
                  <td class="py-3.5 px-4">
                    <div class="font-semibold text-slate-900">${escapeHtml(s.name)}</div>
                    <div class="mt-0.5 text-slate-500">${escapeHtml(s.protocol)}</div>
                  </td>
                  <td class="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    ${escapeHtml(s.zcV20.r1)} / ${escapeHtml(s.zcV20.r5)} / ${escapeHtml(s.zcV20.r10)}
                  </td>
                  <td class="py-3.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    ${escapeHtml(s.bm25Split.r1)} / ${escapeHtml(s.bm25Split.r5)} / ${escapeHtml(s.bm25Split.r10)}
                  </td>
                  <td class="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-blue-700 whitespace-nowrap">
                    ${escapeHtml(s.offlineRrfSim.r1)} / ${escapeHtml(s.offlineRrfSim.r5)} / ${escapeHtml(s.offlineRrfSim.r10)}
                  </td>
                  <td class="py-3.5 px-4 text-slate-600 leading-relaxed max-w-sm">
                    ${escapeHtml(s.v21Mechanism)}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}
