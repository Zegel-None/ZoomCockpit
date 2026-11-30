// Main browser entry point & event controller for the :3000 ZoomCockpit Workbench
import {
  appState,
  clearActiveSeen,
  escapeHtml,
  getActiveSeenList,
  getActiveWorkspace,
  toggleSeenFile
} from './state.mjs';
import { renderLocateView } from './render-locate.mjs';
import { renderBenchView, renderBriefView, renderImpactView } from './render-views.mjs';

async function apiGet(path) {
  const resp = await fetch(path);
  const data = await resp.json();
  if (!resp.ok) throw new Error(data?.error || `Request failed (${resp.status})`);
  return data;
}

async function apiPost(path, payload) {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data?.error || `Request failed (${resp.status})`);
  return data;
}

function renderSidebar() {
  const selectEl = document.getElementById('workspace-select');
  const metaEl = document.getElementById('workspace-meta-line');
  const presetEl = document.getElementById('preset-list');
  const seenEl = document.getElementById('seen-mask-list');
  const clearSeenBtn = document.getElementById('clear-seen-btn');
  const footerEl = document.getElementById('engine-footer-summary');

  const ws = getActiveWorkspace();
  if (selectEl && appState.workspaces.length > 0) {
    selectEl.innerHTML = appState.workspaces
      .map((w) => `<option value="${escapeHtml(w.id)}" ${w.id === appState.activeWorkspaceId ? 'selected' : ''}>${escapeHtml(w.label)}</option>`)
      .join('');
  }

  if (metaEl && ws) {
    const cbmStatus = ws.cbmSummary?.available
      ? `${ws.cbmSummary.totalNodes} AST nodes · ${ws.cbmSummary.totalEdges} edges`
      : 'FTS5 + RepoMap-Lite';
    metaEl.textContent = `${ws.sourceFileCount} files · ${cbmStatus}`;
  }

  if (presetEl && ws) {
    presetEl.innerHTML = (ws.presets || []).map((p, idx) => `
      <button
        type="button"
        data-preset-idx="${idx}"
        class="text-left px-3 py-2 rounded-md border border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/30 transition-colors cursor-pointer"
      >
        <div class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(p.label)}</div>
        <div class="mt-0.5 text-xs text-slate-500 line-clamp-2">${escapeHtml(p.note)}</div>
      </button>
    `).join('');
  }

  const seenList = getActiveSeenList();
  if (clearSeenBtn) {
    clearSeenBtn.classList.toggle('hidden', seenList.length === 0);
  }
  if (seenEl) {
    if (seenList.length === 0) {
      seenEl.innerHTML = '<span class="text-slate-500 font-sans">No files masked in this session.</span>';
    } else {
      seenEl.innerHTML = seenList.map((file) => `
        <div class="flex items-center justify-between gap-2 py-1 border-b border-slate-200 last:border-b-0">
          <span class="truncate text-slate-700" title="${escapeHtml(file)}">${escapeHtml(file)}</span>
          <button type="button" data-toggle-seen="${escapeHtml(file)}" class="text-xs font-sans font-semibold text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer">
            Remove
          </button>
        </div>
      `).join('');
    }
  }

  if (footerEl) {
    footerEl.textContent = `v${appState.version} · BLUiR FTS5 · Multilingual ONNX · Symbol-PPR · RRF`;
  }
}

function syncHeaderNav() {
  for (const btn of document.querySelectorAll('[data-nav-tab]')) {
    const tab = btn.getAttribute('data-nav-tab');
    const active = tab === appState.activeTab;
    btn.classList.toggle('border-blue-600', active);
    btn.classList.toggle('text-slate-900', active);
    btn.classList.toggle('border-transparent', !active);
    btn.classList.toggle('text-slate-600', !active);
  }
  const ctaBtn = document.getElementById('header-run-eval-btn');
  if (ctaBtn) {
    ctaBtn.textContent = appState.activeTab === 'bench' ? 'Run Polyglot Eval' : 'Open Benchmark Lab';
  }
}

function renderMainViewport() {
  syncHeaderNav();
  renderSidebar();
  const main = document.getElementById('main-viewport');
  if (!main) return;
  if (appState.activeTab === 'brief') {
    main.innerHTML = renderBriefView();
  } else if (appState.activeTab === 'impact') {
    main.innerHTML = renderImpactView();
  } else if (appState.activeTab === 'bench') {
    main.innerHTML = renderBenchView();
  } else {
    main.innerHTML = renderLocateView();
  }
}

async function runInspectFile(file, startLine = 1, endLine = 80) {
  if (!file) return;
  appState.inspectorLoading = true;
  appState.inspectorError = '';
  renderMainViewport();
  try {
    const data = await apiPost('/api/zoom', {
      workspace: appState.activeWorkspaceId,
      target: file,
      startLine,
      endLine
    });
    appState.inspectorData = data;
  } catch (err) {
    appState.inspectorError = err.message || 'Failed to inspect module.';
  } finally {
    appState.inspectorLoading = false;
    renderMainViewport();
  }
}

async function runLocateQuery({ autoInspectFirst = true } = {}) {
  const q = String(appState.query || '').trim();
  if (!q) {
    appState.locateError = 'Enter a query, symbol name, or stacktrace before running Locate.';
    appState.locateResult = null;
    renderMainViewport();
    return;
  }
  appState.locateLoading = true;
  appState.locateError = '';
  renderMainViewport();
  try {
    const res = await apiPost('/api/locate', {
      workspace: appState.activeWorkspaceId,
      query: q,
      k: appState.k,
      intent: appState.intent,
      includeTests: appState.includeTests,
      excludeSeen: getActiveSeenList()
    });
    appState.locateResult = res;
    const first = res?.diagnostics?.candidates?.[0];
    if (autoInspectFirst && first) {
      const sLine = first.topSymbols?.[0]?.startLine || 1;
      const eLine = Math.max(sLine + 40, first.topSymbols?.[0]?.endLine || 80);
      await runInspectFile(first.file, sLine, eLine);
      return;
    }
  } catch (err) {
    appState.locateError = err.message || 'Locate request failed.';
  } finally {
    appState.locateLoading = false;
    renderMainViewport();
  }
}

async function loadBrief() {
  appState.briefLoading = true;
  renderMainViewport();
  try {
    const params = new URLSearchParams({
      workspace: appState.activeWorkspaceId,
      ...(appState.briefFocus ? { focus: appState.briefFocus } : {})
    });
    appState.briefData = await apiGet(`/api/brief?${params.toString()}`);
  } catch (err) {
    appState.briefData = { markdown: `Failed to load brief: ${err.message}` };
  } finally {
    appState.briefLoading = false;
    renderMainViewport();
  }
}

async function runImpactAnalysis() {
  const ws = getActiveWorkspace();
  const target = (appState.impactTarget || ws?.defaultFile || '').trim();
  if (!target) {
    appState.impactError = 'Enter or select a repository-relative module path.';
    renderMainViewport();
    return;
  }
  appState.impactTarget = target;
  appState.impactLoading = true;
  appState.impactError = '';
  renderMainViewport();
  try {
    appState.impactData = await apiPost('/api/impact', {
      workspace: appState.activeWorkspaceId,
      target
    });
  } catch (err) {
    appState.impactError = err.message || 'Impact analysis failed.';
  } finally {
    appState.impactLoading = false;
    renderMainViewport();
  }
}

async function runLiveBenchmarks() {
  appState.benchLoading = true;
  appState.benchError = '';
  renderMainViewport();
  try {
    appState.benchLiveResult = await apiPost('/api/bench', {});
  } catch (err) {
    appState.benchError = err.message || 'Benchmark execution failed.';
  } finally {
    appState.benchLoading = false;
    renderMainViewport();
  }
}

function switchTab(nextTab) {
  appState.activeTab = nextTab;
  renderMainViewport();
  if (nextTab === 'brief' && !appState.briefData) {
    loadBrief();
  } else if (nextTab === 'impact' && !appState.impactData) {
    runImpactAnalysis();
  }
}

function bindEvents() {
  document.addEventListener('click', (ev) => {
    const navBtn = ev.target.closest('[data-nav-tab]');
    if (navBtn) {
      switchTab(navBtn.getAttribute('data-nav-tab'));
      return;
    }

    if (ev.target.closest('#brand-home-link')) {
      ev.preventDefault();
      switchTab('locate');
      return;
    }

    if (ev.target.closest('#header-run-eval-btn')) {
      if (appState.activeTab !== 'bench') {
        switchTab('bench');
      } else {
        runLiveBenchmarks();
      }
      return;
    }

    if (ev.target.closest('#run-live-bench-btn') || ev.target.closest('[data-trigger-bench]')) {
      runLiveBenchmarks();
      return;
    }

    const presetBtn = ev.target.closest('[data-preset-idx]');
    if (presetBtn) {
      const ws = getActiveWorkspace();
      const preset = ws?.presets?.[Number(presetBtn.getAttribute('data-preset-idx'))];
      if (preset) {
        appState.query = preset.query;
        appState.intent = preset.intent || 'auto';
        appState.activeTab = 'locate';
        runLocateQuery({ autoInspectFirst: true });
      }
      return;
    }

    if (ev.target.closest('#clear-query-btn')) {
      appState.query = '';
      appState.locateError = '';
      appState.locateResult = null;
      renderMainViewport();
      document.getElementById('locate-query-input')?.focus();
      return;
    }

    if (ev.target.closest('#load-default-preset-btn')) {
      const ws = getActiveWorkspace();
      if (ws?.presets?.[0]) {
        appState.query = ws.presets[0].query;
        runLocateQuery({ autoInspectFirst: true });
      }
      return;
    }

    const inspectBtn = ev.target.closest('[data-inspect-file]');
    if (inspectBtn) {
      const file = inspectBtn.getAttribute('data-inspect-file');
      const s = Number(inspectBtn.getAttribute('data-start-line')) || 1;
      const e = Math.max(s + 35, Number(inspectBtn.getAttribute('data-end-line')) || 80);
      appState.inspectorMode = 'source';
      runInspectFile(file, s, e);
      return;
    }

    const modeBtn = ev.target.closest('[data-inspector-mode]');
    if (modeBtn) {
      appState.inspectorMode = modeBtn.getAttribute('data-inspector-mode');
      renderMainViewport();
      return;
    }

    const shiftBtn = ev.target.closest('[data-slice-shift]');
    if (shiftBtn && appState.inspectorData) {
      const delta = Number(shiftBtn.getAttribute('data-slice-shift')) || 0;
      const nextStart = Math.max(1, Math.min(appState.inspectorData.totalLines, appState.inspectorData.startLine + delta));
      runInspectFile(appState.inspectorData.file, nextStart, nextStart + 79);
      return;
    }

    const jumpImpactBtn = ev.target.closest('[data-jump-impact]');
    if (jumpImpactBtn) {
      appState.impactTarget = jumpImpactBtn.getAttribute('data-jump-impact');
      appState.activeTab = 'impact';
      runImpactAnalysis();
      return;
    }

    const openLocateBtn = ev.target.closest('[data-impact-open-locate]');
    if (openLocateBtn) {
      const file = openLocateBtn.getAttribute('data-impact-open-locate');
      appState.activeTab = 'locate';
      renderMainViewport();
      runInspectFile(file, 1, 80);
      return;
    }

    const seenBtn = ev.target.closest('[data-toggle-seen]');
    if (seenBtn) {
      const file = seenBtn.getAttribute('data-toggle-seen');
      toggleSeenFile(file);
      if (appState.activeTab === 'locate' && appState.query.trim()) {
        runLocateQuery({ autoInspectFirst: true });
      } else {
        renderMainViewport();
      }
      return;
    }

    if (ev.target.closest('#clear-seen-btn')) {
      clearActiveSeen();
      if (appState.activeTab === 'locate' && appState.query.trim()) {
        runLocateQuery({ autoInspectFirst: true });
      } else {
        renderMainViewport();
      }
      return;
    }

    if (ev.target.closest('#brief-reset-btn')) {
      appState.briefFocus = '';
      loadBrief();
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'workspace-select') {
      appState.activeWorkspaceId = ev.target.value;
      const ws = getActiveWorkspace();
      appState.query = ws?.presets?.[0]?.query || '';
      appState.impactTarget = ws?.defaultFile || '';
      appState.briefData = null;
      appState.impactData = null;
      appState.inspectorData = null;
      if (appState.activeTab === 'locate') runLocateQuery({ autoInspectFirst: true });
      else if (appState.activeTab === 'brief') loadBrief();
      else if (appState.activeTab === 'impact') runImpactAnalysis();
      else renderMainViewport();
      return;
    }

    if (ev.target.id === 'locate-intent-select') {
      appState.intent = ev.target.value;
      return;
    }
    if (ev.target.id === 'locate-k-select') {
      appState.k = Number(ev.target.value) || 10;
      return;
    }
    if (ev.target.id === 'locate-include-tests') {
      appState.includeTests = Boolean(ev.target.checked);
      return;
    }
    if (ev.target.id === 'impact-quick-select' && ev.target.value) {
      appState.impactTarget = ev.target.value;
      runImpactAnalysis();
    }
  });

  document.addEventListener('submit', (ev) => {
    if (ev.target.id === 'locate-query-form') {
      ev.preventDefault();
      const input = document.getElementById('locate-query-input');
      appState.query = input ? input.value : appState.query;
      runLocateQuery({ autoInspectFirst: true });
      return;
    }
    if (ev.target.id === 'brief-focus-form') {
      ev.preventDefault();
      const input = document.getElementById('brief-focus-input');
      appState.briefFocus = input ? input.value.trim() : '';
      loadBrief();
      return;
    }
    if (ev.target.id === 'impact-form') {
      ev.preventDefault();
      const input = document.getElementById('impact-target-input');
      appState.impactTarget = input ? input.value.trim() : '';
      runImpactAnalysis();
    }
  });
}

async function bootstrap() {
  bindEvents();
  renderMainViewport();
  try {
    const init = await apiGet('/api/workspaces');
    appState.version = init.version || '3.0.0';
    appState.cbmAvailable = Boolean(init.cbmAvailable);
    appState.workspaces = init.workspaces || [];
    appState.externalLedger = init.externalLedger || null;
    const ws = getActiveWorkspace();
    if (ws?.presets?.[0]) appState.query = ws.presets[0].query;
    if (ws?.defaultFile) appState.impactTarget = ws.defaultFile;
    await runLocateQuery({ autoInspectFirst: true });
  } catch (err) {
    appState.locateError = err.message || 'Failed to initialize workbench.';
    renderMainViewport();
  }
}

bootstrap();
