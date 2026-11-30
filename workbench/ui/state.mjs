// Centralized client state and XSS-safe formatting utilities for ZoomCockpit Workbench
export const appState = {
  version: '3.0.0',
  cbmAvailable: false,
  workspaces: [],
  externalLedger: null,
  activeWorkspaceId: 'polyglot-shop',
  activeTab: 'locate',

  // Locate & RRF view state
  query: 'VIP20 voucher rebateCents VAT tax rounding calculation',
  intent: 'auto',
  k: 10,
  includeTests: false,
  seenByWorkspace: {
    'polyglot-shop': [],
    'zoom-cockpit': []
  },
  locateLoading: false,
  locateError: '',
  locateResult: null,

  // Right-hand Inspector state
  inspectorLoading: false,
  inspectorError: '',
  inspectorData: null,
  inspectorMode: 'source', // 'source' | 'skeleton' | 'graph'

  // Brief view state
  briefFocus: '',
  briefLoading: false,
  briefData: null,

  // Impact view state
  impactTarget: '',
  impactLoading: false,
  impactError: '',
  impactData: null,

  // Benchmark Lab state
  benchLoading: false,
  benchError: '',
  benchLiveResult: null
};

export function getActiveWorkspace() {
  return appState.workspaces.find((w) => w.id === appState.activeWorkspaceId) || appState.workspaces[0] || null;
}

export function getActiveSeenList() {
  return appState.seenByWorkspace[appState.activeWorkspaceId] || [];
}

export function toggleSeenFile(file) {
  const cur = new Set(getActiveSeenList());
  if (cur.has(file)) cur.delete(file);
  else cur.add(file);
  appState.seenByWorkspace[appState.activeWorkspaceId] = [...cur];
}

export function clearActiveSeen() {
  appState.seenByWorkspace[appState.activeWorkspaceId] = [];
}

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRankCell(rankVal) {
  if (!rankVal || !Number.isFinite(Number(rankVal))) return '—';
  return `#${Number(rankVal)}`;
}
