// Renders the right-hand progressive Zoom-1/Zoom-2 Source, Skeleton, and Call-Graph Inspector
import { appState, escapeHtml } from './state.mjs';

export function renderInspectorColumn() {
  if (appState.inspectorLoading) {
    return `
      <section aria-label="Module inspector" class="p-6 flex flex-col gap-4">
        <div class="h-5 w-48 bg-slate-100 rounded animate-pulse"></div>
        <div class="h-4 w-64 bg-slate-100 rounded animate-pulse"></div>
        <div class="space-y-2 pt-2">
          <div class="h-4 w-full bg-slate-100 rounded animate-pulse"></div>
          <div class="h-4 w-11/12 bg-slate-100 rounded animate-pulse"></div>
          <div class="h-4 w-10/12 bg-slate-100 rounded animate-pulse"></div>
          <div class="h-4 w-9/12 bg-slate-100 rounded animate-pulse"></div>
        </div>
      </section>
    `;
  }

  if (appState.inspectorError) {
    return `
      <section aria-label="Module inspector" class="p-6">
        <p class="text-sm text-red-600 font-medium">${escapeHtml(appState.inspectorError)}</p>
      </section>
    `;
  }

  const data = appState.inspectorData;
  if (!data) {
    return `
      <section aria-label="Module inspector" class="p-6 flex flex-col justify-center min-h-[360px]">
        <h2 class="text-sm font-semibold text-slate-900 mb-1">Progressive Zoom Inspector</h2>
        <p class="text-sm text-slate-600 leading-relaxed max-w-md">
          Select any candidate file or symbol span from the ranking table to inspect its bounded line-numbered source slice, AST skeleton, or 2-hop call neighborhood.
        </p>
      </section>
    `;
  }

  const mode = appState.inspectorMode;
  let bodyContent = '';
  if (mode === 'skeleton') {
    bodyContent = `
      <pre class="text-xs font-mono leading-relaxed text-slate-800 overflow-x-auto whitespace-pre p-4 bg-slate-50 border border-slate-200 rounded-md">${escapeHtml(data.skeleton || 'No skeleton available.')}</pre>
    `;
  } else if (mode === 'graph') {
    bodyContent = `
      <pre class="text-xs font-mono leading-relaxed text-slate-800 overflow-x-auto whitespace-pre-wrap p-4 bg-slate-50 border border-slate-200 rounded-md">${escapeHtml(data.graphView || 'No graph edges recorded for this module.')}</pre>
    `;
  } else {
    const rowsHtml = (data.slice || []).map((row) => `
      <div class="flex hover:bg-slate-100/80">
        <span class="w-12 shrink-0 select-none pr-3 text-right text-slate-400 font-mono tabular-nums">${row.line}</span>
        <span class="flex-1 whitespace-pre font-mono text-slate-800">${escapeHtml(row.code)}</span>
      </div>
    `).join('');
    bodyContent = `
      <div class="text-xs leading-5 overflow-x-auto p-3 bg-slate-50 border border-slate-200 rounded-md">
        ${rowsHtml}
      </div>
    `;
  }

  return `
    <section aria-label="Module inspector" class="p-6 flex flex-col gap-4">
      <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-slate-900 font-mono truncate" title="${escapeHtml(data.file)}">
            ${escapeHtml(data.file)}
          </h2>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
            <span>Lines ${data.startLine}–${data.endLine} of ${data.totalLines}</span>
            <span aria-hidden="true">·</span>
            <span>Skeleton ${data.skeletonTokens} tok</span>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button type="button" data-jump-impact="${escapeHtml(data.file)}" class="px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer">
            Check Impact
          </button>
        </div>
      </div>

      <!-- Functional Segmented Control for Zoom Level -->
      <div class="flex items-center justify-between gap-3">
        <div role="tablist" aria-label="Inspector zoom mode" class="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button type="button" role="tab" aria-selected="${mode === 'source'}" data-inspector-mode="source" class="px-3 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${mode === 'source' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}">
            Bounded Source
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'skeleton'}" data-inspector-mode="skeleton" class="px-3 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${mode === 'skeleton' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}">
            AST Skeleton
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'graph'}" data-inspector-mode="graph" class="px-3 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${mode === 'graph' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}">
            2-Hop Graph
          </button>
        </div>

        ${data.totalLines > 80 ? `
          <div class="flex items-center gap-1.5 text-xs font-mono tabular-nums">
            <button type="button" data-slice-shift="-60" class="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer" ${data.startLine <= 1 ? 'disabled' : ''}>
              Prev 60
            </button>
            <button type="button" data-slice-shift="60" class="px-2 py-1 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer" ${data.endLine >= data.totalLines ? 'disabled' : ''}>
              Next 60
            </button>
          </div>
        ` : ''}
      </div>

      ${bodyContent}
    </section>
  `;
}
