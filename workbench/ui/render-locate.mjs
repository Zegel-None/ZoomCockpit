// Renders the Locate & RRF Channel Diagnostic Workspace (Query bar + RRF(k=60) table + Inspector split)
import { appState, escapeHtml, formatRankCell, getActiveSeenList } from './state.mjs';
import { renderInspectorColumn } from './render-inspector.mjs';

function renderSignalSummaryBar(diag) {
  if (!diag) return '';
  const entities = diag.signals?.entities || [];
  const stackCount = diag.signals?.stackFrames?.length || 0;
  return `
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 border-b border-slate-200 px-6 py-2.5 bg-slate-50/60 font-mono tabular-nums">
      <span>Engine: ${escapeHtml(diag.engine)}</span>
      <span aria-hidden="true">·</span>
      <span>Regime: ${escapeHtml(diag.regime || 'NL')}</span>
      <span aria-hidden="true">·</span>
      <span>Intent: ${escapeHtml(diag.intent)}</span>
      <span aria-hidden="true">·</span>
      <span>ONNX: ${diag.localModelsReady ? 'warm/ready' : 'ast+fts5 offline'}</span>
      <span aria-hidden="true">·</span>
      <span>Corpus: ${diag.indexedFiles} files / ${diag.indexedSymbols} AST symbols</span>
      <span aria-hidden="true">·</span>
      <span>Latency: ${Number(diag.elapsedMs || 0).toFixed(1)} ms</span>
      ${stackCount > 0 ? `<span aria-hidden="true">·</span><span class="text-blue-700 font-semibold">Stack frames parsed: ${stackCount}</span>` : ''}
      ${entities.length > 0 ? `<span aria-hidden="true">·</span><span>Entities: ${escapeHtml(entities.slice(0, 5).join(', '))}</span>` : ''}
    </div>
  `;
}

function renderCandidatesTable(diag) {
  if (appState.locateLoading) {
    return `
      <div class="p-6 space-y-3">
        ${Array.from({ length: 6 }, () => `<div class="h-10 w-full bg-slate-100 rounded animate-pulse"></div>`).join('')}
      </div>
    `;
  }

  if (appState.locateError) {
    return `
      <div role="alert" class="m-6 p-4 border border-red-200 bg-red-50/60 rounded-md text-sm text-red-700">
        ${escapeHtml(appState.locateError)}
      </div>
    `;
  }

  const candidates = diag?.candidates || [];
  if (candidates.length === 0) {
    return `
      <div class="p-8 text-center">
        <h3 class="text-sm font-semibold text-slate-900 mb-1">No Matching Candidates</h3>
        <p class="text-sm text-slate-600 max-w-md mx-auto mb-4">
          Enter a task description, identifier, HTTP status code, or multi-language stacktrace above, or select a preset in the left sidebar.
        </p>
        <button type="button" id="load-default-preset-btn" class="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer">
          Load Sample Query
        </button>
      </div>
    `;
  }

  const seenSet = new Set(getActiveSeenList());
  const selectedFile = appState.inspectorData?.file || '';

  const rowsHtml = candidates.map((cand) => {
    const isSelected = selectedFile === cand.file;
    const isSeen = seenSet.has(cand.file) || cand.seen;
    const ch = cand.channels || {};
    const reasonText = cand.matchedTerms?.length
      ? `Matched: ${cand.matchedTerms.join(', ')}`
      : (cand.via ? `Via ${cand.via.type} from ${cand.via.from}` : (cand.zone === 'graph' ? '1-hop Graph-PPR collaborator' : 'Direct match'));

    const symbolsHtml = (cand.topSymbols || []).map((sym) => `
      <button
        type="button"
        data-inspect-file="${escapeHtml(cand.file)}"
        data-start-line="${sym.startLine}"
        data-end-line="${sym.endLine}"
        class="text-xs font-mono text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
        title="Inspect ${escapeHtml(sym.name)} (${sym.startLine}-${sym.endLine})"
      >${escapeHtml(sym.name)}:${sym.startLine}-${sym.endLine}</button>
    `).join('<span class="text-slate-300 mx-1" aria-hidden="true">·</span>');

    return `
      <tr class="border-b border-slate-200 transition-colors ${isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'} ${isSeen ? 'opacity-65' : ''}">
        <td class="py-3 pl-4 pr-2 text-right font-mono text-xs font-semibold text-slate-700 tabular-nums align-top">
          ${cand.rank}
        </td>
        <td class="py-3 px-2 align-top min-w-[185px]">
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-inspect-file="${escapeHtml(cand.file)}"
              data-start-line="${cand.topSymbols?.[0]?.startLine || 1}"
              data-end-line="${cand.topSymbols?.[0]?.endLine || 80}"
              class="text-left text-sm font-semibold font-mono text-slate-900 hover:text-blue-700 break-all cursor-pointer"
            >${escapeHtml(cand.file)}</button>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span>${cand.zone === 'graph' ? 'Zero-lexical graph collaborator' : 'Direct / hybrid candidate'}</span>
            ${isSeen ? '<span aria-hidden="true">·</span><span class="text-amber-700 font-semibold">Seen partition</span>' : ''}
            <span aria-hidden="true">·</span>
            <span>${escapeHtml(reasonText)}</span>
          </div>
          ${symbolsHtml ? `<div class="mt-1.5 flex flex-wrap items-center gap-y-1">${symbolsHtml}</div>` : ''}
        </td>
        <td class="py-3 px-2 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums align-top">
          ${Number(cand.rrfScore || 0).toFixed(5)}
        </td>
        <td class="py-3 px-1.5 text-right font-mono text-xs text-slate-700 tabular-nums align-top">
          ${formatRankCell(ch.ftsRank)}
        </td>
        <td class="py-3 px-1.5 text-right font-mono text-xs text-slate-700 tabular-nums align-top">
          ${formatRankCell(ch.symbolRank)}
        </td>
        <td class="py-3 px-1.5 text-right font-mono text-xs text-slate-700 tabular-nums align-top">
          ${formatRankCell(ch.semanticRank)}
        </td>
        <td class="py-3 px-1.5 text-right font-mono text-xs text-slate-700 tabular-nums align-top">
          ${formatRankCell(ch.graphRank)}
        </td>
        <td class="py-3 px-1.5 text-right font-mono text-xs text-slate-700 tabular-nums align-top">
          ${formatRankCell(ch.structuredRank)}
        </td>
        <td class="py-3 pl-1.5 pr-4 text-right align-top">
          <button
            type="button"
            data-toggle-seen="${escapeHtml(cand.file)}"
            aria-label="${isSeen ? `Unmark ${escapeHtml(cand.file)} as seen` : `Mark ${escapeHtml(cand.file)} as seen`}"
            class="px-2 py-0.5 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${isSeen ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'border-slate-300 text-slate-700 hover:bg-slate-100'}"
          >${isSeen ? 'Unmark' : 'Seen'}</button>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="overflow-x-auto">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
            <th scope="col" class="py-2.5 pl-4 pr-2 text-right w-9">#</th>
            <th scope="col" class="py-2.5 px-2">Candidate Module &amp; Symbols</th>
            <th scope="col" class="py-2.5 px-2 text-right whitespace-nowrap" title="Unweighted Cormack RRF(k=60): sum of 1 / (60 + rank)">RRF</th>
            <th scope="col" class="py-2.5 px-1.5 text-right whitespace-nowrap" title="BLUiR 4-Field BM25+ &amp; RM3 Rank">BLUiR</th>
            <th scope="col" class="py-2.5 px-1.5 text-right whitespace-nowrap" title="Exact AST Symbol Definition IDF Rank">Sym</th>
            <th scope="col" class="py-2.5 px-1.5 text-right whitespace-nowrap" title="Offline Multilingual Static Vector Rank">Sem</th>
            <th scope="col" class="py-2.5 px-1.5 text-right whitespace-nowrap" title="Symbol-Level Max-Node IDF-PPR Rank (alpha=0.15)">PPR</th>
            <th scope="col" class="py-2.5 px-1.5 text-right whitespace-nowrap" title="Stacktrace &amp; Explicit Path Channel Rank">Path</th>
            <th scope="col" class="py-2.5 pl-1.5 pr-4 text-right whitespace-nowrap">Mask</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `;
}

export function renderLocateView() {
  const diag = appState.locateResult?.diagnostics || null;
  return `
    <div class="flex flex-col">
      <!-- Locate Query Form -->
      <form id="locate-query-form" class="p-6 border-b border-slate-200 bg-white">
        <div class="flex flex-col gap-3">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <label for="locate-query-input" class="text-sm font-semibold text-slate-900">
              Task Query or Multi-Language Stacktrace
            </label>
            <span class="text-xs text-slate-500">
              Unweighted RRF(k=60) across SQLite FTS5 chunks · Exact AST Symbol IDF · Symbol-PPR (α=0.15) · Stacktrace frames
            </span>
          </div>

          <div class="flex flex-col md:flex-row gap-3">
            <textarea
              id="locate-query-input"
              rows="2"
              placeholder="Enter symbols, bug symptoms, HTTP codes, or paste a Python / JVM / TS / Go / Rust stacktrace…"
              class="flex-1 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600"
            >${escapeHtml(appState.query)}</textarea>

            <div class="flex items-stretch gap-2 shrink-0">
              <button
                type="submit"
                class="px-5 py-2 text-sm font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >${appState.locateLoading ? 'Locating…' : 'Run Locate'}</button>
              <button
                type="button"
                id="clear-query-btn"
                class="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >Clear</button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
            <div class="flex items-center gap-2">
              <label for="locate-intent-select" class="font-semibold text-slate-600">Intent:</label>
              <select id="locate-intent-select" class="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900">
                <option value="auto" ${appState.intent === 'auto' ? 'selected' : ''}>auto (detect test / stacktrace)</option>
                <option value="explore" ${appState.intent === 'explore' ? 'selected' : ''}>explore (production code)</option>
                <option value="trace" ${appState.intent === 'trace' ? 'selected' : ''}>trace (innermost stack frame first)</option>
                <option value="test" ${appState.intent === 'test' ? 'selected' : ''}>test (include test suites)</option>
              </select>
            </div>

            <div class="flex items-center gap-2">
              <label for="locate-k-select" class="font-semibold text-slate-600">Top-K:</label>
              <select id="locate-k-select" class="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono tabular-nums text-slate-900">
                <option value="5" ${appState.k === 5 ? 'selected' : ''}>5</option>
                <option value="10" ${appState.k === 10 ? 'selected' : ''}>10</option>
                <option value="15" ${appState.k === 15 ? 'selected' : ''}>15</option>
              </select>
            </div>

            <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input type="checkbox" id="locate-include-tests" class="rounded border-slate-300 text-blue-600" ${appState.includeTests ? 'checked' : ''} />
              <span>Include test files</span>
            </label>
          </div>
        </div>
      </form>

      ${renderSignalSummaryBar(diag)}

      <!-- Split Main Region: Left Ranking Table + Right Source/Skeleton Inspector -->
      <div class="grid grid-cols-1 xl:grid-cols-12 items-stretch">
        <div class="xl:col-span-7 border-b xl:border-b-0 xl:border-r border-slate-200 min-w-0">
          ${renderCandidatesTable(diag)}
        </div>
        <div class="xl:col-span-5 min-w-0 bg-white">
          ${renderInspectorColumn()}
        </div>
      </div>
    </div>
  `;
}
