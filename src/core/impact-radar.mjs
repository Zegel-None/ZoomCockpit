// 多语言跨文件符号、CBM 图谱调用边、HTTP 路由与 UI 锚点影响面雷达（零宿主耦合，<= 350 行）
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { walk } from '../shared/fs-walk.mjs';
import { discoverRepoScanDirs } from './cockpit-cache.mjs';
import { queryCbmImpactGraph } from './cockpit-cbm.mjs';
import { collectGitDiffChanges, extractGitCochangeEdges } from './git-cochange.mjs';
import { maskCommentsAndStrings } from './js-mask-lexer.mjs';
import { finalizeCliTextView, parseBudgetOption } from './view-budget.mjs';
import { formatMultiHopSectionLines, IR_TEST_RE, irInferMultiHopTests } from './impact-multihop.mjs';

const IR_SKIP_DIRS = [
  'node_modules', '.git', '.donegate', '.cockpit', '.dsh', '.deps', '.venv', 'venv',
  '__pycache__', '.pytest_cache', 'target', 'build', 'dist', '_dist', '.next', 'vendor', 'coverage', 'reports'
];
const IR_TEXT_EXTS = new Set([
  '.mjs', '.cjs', '.js', '.ts', '.tsx', '.jsx', '.mts', '.cts', '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.c', '.cpp', '.h',
  '.json', '.toml', '.yml', '.yaml', '.cmd', '.sh'
]);
const IR_GENERIC_ANCHORS = new Set([
  'app', 'root', 'main', 'title', 'name', 'id', 'list', 'body', 'header', 'footer',
  'icon', 'btn', 'card', 'modal', 'light', 'dark', 'true', 'false', 'index', 'contract', 'shared', 'types', 'utils'
]);
const JS_DECL_RE = /^export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\s*\*?\s*|(?:abstract\s+)?class\s+|(?:const|let|var|type|interface|enum)\s+)([A-Za-z_$][\w$]*)/gm;
const JS_LIST_RE = /^export\s*\{([^}]*)\}/gm;

function irIsSpecificAnchor(token) {
  const clean = String(token || '').trim();
  return Boolean(clean) && !IR_GENERIC_ANCHORS.has(clean.toLowerCase());
}

function irRegisterApiRouteVariants(addFn, rawRoute) {
  const clean = rawRoute.replace(/\/+$/, '');
  addFn(clean, 'api-route');
  const apiIdx = clean.indexOf('/api/');
  if (apiIdx > 0) addFn(clean.slice(apiIdx + 4), 'sub-route');
}

function irScanDomAndRouteAnchors(raw, addAnchor) {
  for (const m of raw.matchAll(/\bid=(?:\\)?["']([A-Za-z][A-Za-z0-9_-]+)(?:\\)?["']/g)) {
    if (!m[1].includes('${')) addAnchor(m[1], 'dom-id');
  }
  for (const m of raw.matchAll(/\b(data-[a-z][a-z0-9-]*)=(?:\\)?["']([A-Za-z0-9_-]+)(?:\\)?["']/g)) {
    if (m[1] !== 'data-tip' && !m[2].includes('${')) addAnchor(`${m[1]}="${m[2]}"`, 'data-attr');
  }
  for (const m of raw.matchAll(/(\/(?:[A-Za-z0-9_-]+\/)?api\/[A-Za-z0-9_./-]+)/g)) {
    irRegisterApiRouteVariants(addAnchor, m[1]);
  }
}

function irExtractJsExports(raw, addAnchor) {
  const masked = maskCommentsAndStrings(raw, '.mjs');
  for (const m of masked.matchAll(JS_DECL_RE)) addAnchor(m[1], 'export');
  for (const m of masked.matchAll(JS_LIST_RE)) {
    for (const part of m[1].split(',')) {
      const cleaned = part.trim().replace(/^type\s+/, '').trim();
      const exported = (cleaned.split(/\s+as\s+/)[1] || cleaned.split(/\s+as\s+/)[0] || '').trim();
      if (/^[A-Za-z_$][\w$]*$/.test(exported)) addAnchor(exported, 'export');
    }
  }
}

function irExtractPolyglotExports(raw, relPath, addAnchor) {
  if (/\.(mjs|cjs|js|ts|tsx|jsx|mts|cts)$/i.test(relPath)) {
    irExtractJsExports(raw, addAnchor);
    return;
  }
  if (/\.py$/i.test(relPath)) {
    for (const m of raw.matchAll(/^(?:async\s+def|def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) addAnchor(m[1], 'export');
    return;
  }
  if (/\.go$/i.test(relPath)) {
    for (const m of raw.matchAll(/^(?:func(?:\s*\([^)]+\))?|type)\s+([A-Z][A-Za-z0-9_]*)\b/gm)) addAnchor(m[1], 'export');
    return;
  }
  if (/\.rs$/i.test(relPath)) {
    for (const m of raw.matchAll(/^pub(?:\([^)]+\))?\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) addAnchor(m[1], 'export');
  }
}

function irExtractAnchorsFromFile(raw, relPath) {
  const anchors = new Map();
  const addAnchor = (token, kind) => {
    if (irIsSpecificAnchor(token) && !anchors.has(token)) anchors.set(token, kind);
  };
  const baseName = basename(relPath);
  if (/\.(json|jsonl|toml|yml|yaml|cmd|sh)$/i.test(baseName)) addAnchor(baseName, 'config-file');
  irExtractPolyglotExports(raw, relPath, addAnchor);
  irScanDomAndRouteAnchors(raw, addAnchor);
  const stem = baseName.replace(/\.[a-z0-9]+$/i, '');
  if (stem && !IR_GENERIC_ANCHORS.has(stem.toLowerCase())) addAnchor(stem, 'module-stem');
  return anchors;
}

function irAddSingleFileAnchors(root, absFile, selfFiles, put) {
  const rel = relative(root, absFile).split(sep).join('/');
  selfFiles.add(rel);
  for (const [tok, kind] of irExtractAnchorsFromFile(readFileSync(absFile, 'utf8'), rel).entries()) put(tok, kind, rel);
}

function irAddSingleRawTarget(root, rawTarget, selfFiles, put) {
  const candAbs = resolve(root, rawTarget);
  if (existsSync(candAbs)) {
    const st = statSync(candAbs);
    if (st.isDirectory()) {
      for (const f of walk(candAbs, { skipDirs: IR_SKIP_DIRS }).files) {
        if (IR_TEXT_EXTS.has(extname(f).toLowerCase())) irAddSingleFileAnchors(root, f, selfFiles, put);
      }
      return;
    }
    if (st.isFile()) irAddSingleFileAnchors(root, candAbs, selfFiles, put);
    return;
  }
  if (rawTarget.includes('/api/')) {
    irRegisterApiRouteVariants((tok, kind) => put(tok, kind, 'cli'), rawTarget);
    return;
  }
  const isDomHash = rawTarget.startsWith('#');
  put(isDomHash ? rawTarget.slice(1) : rawTarget, isDomHash ? 'dom-id' : 'literal', 'cli');
}

function irResolveSearchAnchors(root, rawTargets) {
  const selfFiles = new Set(), anchorMap = new Map();
  const put = (tok, kind, source) => {
    if (irIsSpecificAnchor(tok) && !anchorMap.has(tok)) anchorMap.set(tok, { token: tok, kind, source });
  };
  for (const rawTarget of rawTargets) irAddSingleRawTarget(root, rawTarget, selfFiles, put);
  return { selfFiles, anchors: [...anchorMap.values()] };
}

function irCollectRepoCandidateFiles(root, selfFiles, opts) {
  const out = [];
  const scanDirs = Array.isArray(opts?.scanDirs) && opts.scanDirs.length > 0 ? opts.scanDirs : discoverRepoScanDirs(root);
  for (const d of scanDirs) {
    const absDir = join(root, d);
    if (!existsSync(absDir)) continue;
    for (const f of walk(absDir, { skipDirs: IR_SKIP_DIRS }).files) {
      const rel = relative(root, f).split(sep).join('/');
      if (!selfFiles.has(rel) && IR_TEXT_EXTS.has(extname(rel).toLowerCase())) out.push({ abs: f, rel });
    }
  }
  for (const rc of readdirSync(root).filter((n) => !n.startsWith('.') && IR_TEXT_EXTS.has(extname(n).toLowerCase()))) {
    const p = join(root, rc);
    if (!selfFiles.has(rc) && existsSync(p) && statSync(p).isFile()) out.push({ abs: p, rel: rc });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function irCheckKindBoundary(raw, idx, endIdx, kind) {
  const prev = idx > 0 ? raw[idx - 1] : '', next = endIdx < raw.length ? raw[endIdx] : '';
  if (kind === 'sub-route') return /['"`]/.test(prev) && /['"`?#]/.test(next);
  if (kind === 'api-route') return !/[A-Za-z0-9_./-]/.test(next);
  if (kind === 'module-stem' || kind === '1hop-module') return /['"`/\\.]/.test(prev) && (next === '.' || /['"`/\s)]/.test(next));
  if (kind === 'dom-id') return /[#='"`]/.test(prev) && !/[A-Za-z0-9_-]/.test(next);
  if (kind === 'config-file') return !/[A-Za-z0-9_.-]/.test(prev) && !/[A-Za-z0-9_.-]/.test(next);
  return !/[A-Za-z0-9_$-]/.test(prev) && !/[A-Za-z0-9_$-]/.test(next);
}

function irFindFirstBoundedHit(raw, anchor) {
  const { token, kind } = anchor;
  if (kind === 'data-attr') {
    const eqIdx = token.indexOf('='), attr = token.slice(0, eqIdx), val = token.slice(eqIdx + 2, -1);
    for (const pat of [`${attr}="${val}"`, `${attr}='${val}'`, `${attr}=\\"${val}\\"`]) {
      const pIdx = raw.indexOf(pat);
      if (pIdx >= 0) return pIdx;
    }
    return -1;
  }
  let pos = raw.indexOf(token);
  while (pos >= 0) {
    if (irCheckKindBoundary(raw, pos, pos + token.length, kind)) return pos;
    pos = raw.indexOf(token, pos + 1);
  }
  return -1;
}

function irFindAnchorHitsInText(raw, anchors) {
  const matched = [];
  for (const a of anchors) {
    const idx = irFindFirstBoundedHit(raw, a);
    if (idx >= 0) matched.push({ token: a.token, kind: a.kind, line: raw.slice(0, idx).split('\n').length });
  }
  return matched;
}

function irMergeCbmHitsByFile(cbmEdges) {
  const map = new Map();
  for (const e of cbmEdges || []) {
    if (!map.has(e.file)) map.set(e.file, []);
    const arr = map.get(e.file);
    if (!arr.some((x) => x.token === e.token && x.kind === e.kind)) {
      arr.push({ token: e.token, kind: e.kind, line: e.line || 1 });
    }
  }
  return map;
}

function irAuditRemovedDecls(root, removedDecls, candidateTexts) {
  if (!Array.isArray(removedDecls) || removedDecls.length === 0) {
    return { residualWarnings: [], residualHitsByFile: new Map() };
  }
  const currentAnchorsCache = new Map();
  const getCurrentAnchors = (rel) => {
    if (currentAnchorsCache.has(rel)) return currentAnchorsCache.get(rel);
    const abs = join(root, rel);
    let anchors = new Map();
    if (existsSync(abs)) {
      try { anchors = irExtractAnchorsFromFile(readFileSync(abs, 'utf8'), rel); } catch { /* ignore */ }
    }
    currentAnchorsCache.set(rel, anchors);
    return anchors;
  };

  const residualWarnings = [];
  const residualHitsByFile = new Map();
  for (const decl of removedDecls) {
    if (!irIsSpecificAnchor(decl.symbol)) continue;
    const stillPresent = getCurrentAnchors(decl.file).has(decl.symbol);
    const kind = stillPresent ? 'signature_changed_callers' : 'dangling_removed_symbol';
    const hitKind = stillPresent ? 'residual-signature' : 'residual-dangling';
    const anchor = { token: decl.symbol, kind: 'export' };
    const refs = [];
    for (const [rel, raw] of candidateTexts.entries()) {
      const idx = irFindFirstBoundedHit(raw, anchor);
      if (idx < 0) continue;
      const line = raw.slice(0, idx).split('\n').length;
      refs.push({ file: rel, line });
      if (!residualHitsByFile.has(rel)) residualHitsByFile.set(rel, []);
      residualHitsByFile.get(rel).push({ token: decl.symbol, kind: hitKind, line });
    }
    if (refs.length > 0) {
      residualWarnings.push({
        kind,
        symbol: decl.symbol,
        definedIn: decl.file,
        removedLine: decl.removedLine,
        totalReferences: refs.length,
        references: refs.slice(0, 12)
      });
    }
  }
  return { residualWarnings, residualHitsByFile };
}

function irCollectGitCochangeHits(root, selfFiles, candidates, alreadyAffectedSet) {
  if (selfFiles.size === 0 || !existsSync(join(root, '.git'))) return [];
  const allFiles = [...selfFiles, ...candidates.map((c) => c.rel)];
  const idx = new Map(allFiles.map((f, i) => [f, i]));
  const edges = extractGitCochangeEdges(root, allFiles, idx);
  if (!edges.length) return [];

  const selfIdxSet = new Set([...selfFiles].map((f) => idx.get(f)).filter((i) => i !== undefined));
  const bySelf = new Map();
  for (const e of edges) {
    if (selfIdxSet.has(e.u) && !selfIdxSet.has(e.v)) {
      const sf = allFiles[e.u], partner = allFiles[e.v];
      if (alreadyAffectedSet.has(partner)) continue;
      if (!bySelf.has(sf)) bySelf.set(sf, []);
      bySelf.get(sf).push({ file: partner, source: sf, ochiai: e.ochiai, coCount: e.coCount });
    } else if (selfIdxSet.has(e.v) && !selfIdxSet.has(e.u)) {
      const sf = allFiles[e.v], partner = allFiles[e.u];
      if (alreadyAffectedSet.has(partner)) continue;
      if (!bySelf.has(sf)) bySelf.set(sf, []);
      bySelf.get(sf).push({ file: partner, source: sf, ochiai: e.ochiai, coCount: e.coCount });
    }
  }

  const picked = new Map();
  for (const list of bySelf.values()) {
    list.sort((a, b) => b.ochiai - a.ochiai || b.coCount - a.coCount || a.file.localeCompare(b.file));
    for (const item of list.slice(0, 4)) {
      if (!picked.has(item.file) || item.ochiai > picked.get(item.file).ochiai) {
        picked.set(item.file, item);
      }
    }
  }
  return [...picked.values()].sort((a, b) => b.ochiai - a.ochiai || a.file.localeCompare(b.file));
}

function irInferTransitiveTests(candidates, candidateTexts, affectedProdFiles, directTestSet) {
  const prodStems = [...new Set(
    affectedProdFiles.map((p) => basename(p.file).replace(/\.[a-z0-9]+$/i, '')).filter((s) => s && !IR_GENERIC_ANCHORS.has(s.toLowerCase()))
  )];
  if (prodStems.length === 0) return [];
  const stemAnchors = prodStems.map((s) => ({ token: s, kind: '1hop-module' }));
  const inferred = [];
  for (const { abs, rel } of candidates) {
    if (!IR_TEST_RE.test(rel) || directTestSet.has(rel)) continue;
    const raw = candidateTexts.get(rel) ?? readFileSync(abs, 'utf8');
    const hits = irFindAnchorHitsInText(raw, stemAnchors);
    if (hits.length > 0) inferred.push({ file: rel, hitCount: hits.length, hits });
  }
  return inferred;
}

function irCollectTestCommands(affectedTests, transitiveTests, multiHopTests) {
  const allRecFiles = [...new Set([...affectedTests, ...transitiveTests, ...multiHopTests].map((t) => t.file))];
  const vitestTargets = allRecFiles.filter((f) => /\.(?:test|spec)\.(?:mjs|cjs|js|ts|tsx|jsx)$/i.test(f));
  const pytestTargets = allRecFiles.filter((f) => /\.py$/i.test(f));
  const goTargets = [...new Set(allRecFiles.filter((f) => /_test\.go$/i.test(f)).map((f) => `./${f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''}`.replace(/\/$/, '')))];
  const cargoTargets = allRecFiles.filter((f) => /_test\.rs$/i.test(f));
  const fixtureTargets = allRecFiles.filter((f) => /-fixtures\.mjs$|^runner\/self-test\.mjs$/i.test(f));
  return {
    suggestedVitestCommand: vitestTargets.length > 0 ? `npx vitest run ${vitestTargets.join(' ')}` : null,
    suggestedPytestCommand: pytestTargets.length > 0 ? `pytest ${pytestTargets.join(' ')}` : null,
    suggestedGoTestCommand: goTargets.length > 0 ? `go test ${goTargets.join(' ')}` : null,
    suggestedCargoTestCommand: cargoTargets.length > 0 ? 'cargo test' : null,
    suggestedFixtureCommands: fixtureTargets.map((f) => `node ${f}`)
  };
}

function irComputeHubRisk(affectedProdFiles, affectedTests, transitiveTests, multiHopTests) {
  const fanIn = affectedProdFiles.length;
  const testCount = new Set([...affectedTests, ...transitiveTests, ...multiHopTests].map((t) => t.file)).size;
  if (fanIn >= 12 || testCount >= 15) {
    return {
      level: 'high',
      fanIn,
      testCount,
      tag: '[hub:escalate-tests]',
      advice: '高扇入共享枢纽变更：除精准单测外，建议追加全量测试套件回归验证。'
    };
  }
  return { level: 'normal', fanIn, testCount };
}

export function analyzeImpactRadar(projectRoot, rawTargets = [], opts = {}) {
  const t0 = Date.now(), root = resolve(projectRoot);
  const cliPrefix = opts?.cliPrefix || 'zoom-cockpit';
  if (!existsSync(root)) {
    return { exitCode: 3, error: `用法：${cliPrefix} impact <file-or-anchor...> [--diff] [--json]` };
  }

  let effectiveTargets = Array.isArray(rawTargets) ? [...rawTargets] : [];
  let diffInfo = null;
  if (opts?.diff) {
    diffInfo = collectGitDiffChanges(root, { baseRef: opts.baseRef || '' });
    if (!diffInfo.isGitRepo && effectiveTargets.length === 0) {
      return { exitCode: 3, error: '当前目录不是 Git 仓库，无法使用 --diff 模式，请显式传入目标文件或符号锚点。' };
    }
    const merged = new Set([...diffInfo.changedFiles, ...effectiveTargets]);
    effectiveTargets = [...merged];
    if (effectiveTargets.length === 0) {
      return {
        exitCode: 0,
        status: 'clean_worktree',
        diffMode: true,
        baseRef: diffInfo.baseRef,
        durationMs: Date.now() - t0,
        targets: [],
        extractedAnchorCount: 0,
        selfContracts: [],
        crossContractIds: [],
        affectedTests: [],
        transitiveTests: [],
        multiHopTests: [],
        affectedProdFiles: [],
        affectedAdrs: [],
        residualWarnings: [],
        hubRisk: { level: 'normal', fanIn: 0, testCount: 0 },
        suggestedVitestCommand: null,
        suggestedPytestCommand: null,
        suggestedGoTestCommand: null,
        suggestedCargoTestCommand: null,
        suggestedFixtureCommands: []
      };
    }
  } else if (effectiveTargets.length === 0) {
    return { exitCode: 3, error: `用法：${cliPrefix} impact <file-or-anchor...> [--diff] [--json]` };
  }

  const { selfFiles, anchors } = irResolveSearchAnchors(root, effectiveTargets);
  const resolveOwners = typeof opts?.ownerResolver === 'function' ? opts.ownerResolver : () => [];
  const selfContracts = new Set([...selfFiles].flatMap((sf) => resolveOwners(sf)));
  const candidates = irCollectRepoCandidateFiles(root, selfFiles, opts);
  const cbmByFile = irMergeCbmHitsByFile(queryCbmImpactGraph(root, selfFiles, effectiveTargets, { handle: opts.handle }));

  const candidateTexts = new Map();
  for (const { abs, rel } of candidates) {
    try { candidateTexts.set(rel, readFileSync(abs, 'utf8')); } catch { /* ignore */ }
  }

  const { residualWarnings, residualHitsByFile } = diffInfo?.removedDecls?.length
    ? irAuditRemovedDecls(root, diffInfo.removedDecls, candidateTexts)
    : { residualWarnings: [], residualHitsByFile: new Map() };

  const affectedTests = [], affectedProdFiles = [], crossContractSet = new Set();
  const alreadyAffectedSet = new Set();
  for (const { rel } of candidates) {
    const raw = candidateTexts.get(rel);
    if (raw === undefined) continue;
    const textHits = irFindAnchorHitsInText(raw, anchors);
    const cbmHits = (cbmByFile.get(rel) || []).filter((ch) => !textHits.some((th) => th.token === ch.token));
    const resHits = (residualHitsByFile.get(rel) || []).filter(
      (rh) => !textHits.some((th) => th.token === rh.token) && !cbmHits.some((ch) => ch.token === rh.token)
    );
    const hits = [...resHits, ...textHits, ...cbmHits];
    if (hits.length === 0) continue;
    alreadyAffectedSet.add(rel);
    if (IR_TEST_RE.test(rel)) {
      affectedTests.push({ file: rel, hitCount: hits.length, hits });
      continue;
    }
    const owners = resolveOwners(rel);
    for (const ow of owners) if (!selfContracts.has(ow)) crossContractSet.add(ow);
    affectedProdFiles.push({ file: rel, owners, hitCount: hits.length, hits });
  }

  const cochangeHits = irCollectGitCochangeHits(root, selfFiles, candidates, alreadyAffectedSet);
  for (const ch of cochangeHits) {
    const hit = { token: `${ch.source} (ochiai=${ch.ochiai.toFixed(2)})`, kind: 'git-cochange', line: 1 };
    if (IR_TEST_RE.test(ch.file)) {
      affectedTests.push({ file: ch.file, hitCount: 1, hits: [hit] });
    } else {
      const owners = resolveOwners(ch.file);
      for (const ow of owners) if (!selfContracts.has(ow)) crossContractSet.add(ow);
      affectedProdFiles.push({ file: ch.file, owners, hitCount: 1, hits: [hit] });
    }
  }

  const directTestSet = new Set(affectedTests.map((t) => t.file));
  const transitiveTests = irInferTransitiveTests(candidates, candidateTexts, affectedProdFiles, directTestSet);
  const rawMultiHop = irInferMultiHopTests(root, selfFiles, { maxHops: 3, handle: opts.handle, includeTestCalls: opts.includeTestCalls });
  const multiHopTests = rawMultiHop.filter((t) => !(t.hops === 1 && directTestSet.has(t.file)));
  const affectedAdrs = typeof opts?.adrScanner === 'function'
    ? opts.adrScanner(root, selfFiles, affectedProdFiles, new Set([...selfContracts, ...crossContractSet]))
    : [];
  const hubRisk = irComputeHubRisk(affectedProdFiles, affectedTests, transitiveTests, multiHopTests);

  return {
    exitCode: 0,
    ...(diffInfo ? { diffMode: true, baseRef: diffInfo.baseRef } : {}),
    durationMs: Date.now() - t0,
    targets: effectiveTargets,
    extractedAnchorCount: anchors.length,
    selfContracts: [...selfContracts].sort(),
    crossContractIds: [...crossContractSet].sort(),
    affectedTests,
    transitiveTests,
    multiHopTests,
    affectedProdFiles,
    affectedAdrs,
    residualWarnings,
    hubRisk,
    ...irCollectTestCommands(affectedTests, transitiveTests, multiHopTests)
  };
}

function irEvidenceTag(kind) {
  switch (kind) {
    case 'cbm-call': return '[call]';
    case 'cbm-import': return '[import]';
    case 'cbm-inherit':
    case 'cbm-implements':
    case 'cbm-overrides':
    case 'cbm-override':
    case 'cbm-decorates': return '[inherit]';
    case 'cbm-usage':
    case 'cbm-writes': return '[usage]';
    case 'cbm-test': return '[test]';
    case 'cbm-cochange':
    case 'git-cochange': return '[cochange]';
    case 'export': return '[export]';
    case 'api-route':
    case 'sub-route':
    case 'cbm-route': return '[route]';
    case 'residual-dangling': return '[dangling]';
    case 'residual-signature': return '[sig-change]';
    default: return `[${kind || 'ref'}]`;
  }
}

function irFormatHitList(hits) {
  return hits.map((h) => `${irEvidenceTag(h.kind)} ${h.token}@L${h.line}`).join(', ');
}

function irCollectAllCommands(res) {
  return [
    res.suggestedVitestCommand,
    res.suggestedPytestCommand,
    res.suggestedGoTestCommand,
    res.suggestedCargoTestCommand,
    ...(res.suggestedFixtureCommands || [])
  ].filter(Boolean);
}

function irAppendImpactProdAndAdrs(lines, res, startSec, isGeneric) {
  let sec = startSec;
  lines.push(`\n${++sec}. 波及生产与配置模块（${res.affectedProdFiles.length} 个，完整无截断）：`);
  if (res.affectedProdFiles.length === 0) lines.push('   （未检出跨文件生产引用）');
  for (const p of res.affectedProdFiles) {
    const ownerTag = isGeneric ? '' : ` (${p.owners.join(',') || '共享'})`;
    lines.push(`   · ${p.file}${ownerTag} [${irFormatHitList(p.hits)}]`);
  }
  if (res.affectedAdrs?.length > 0) {
    lines.push(`\n${++sec}. 关联历史架构决策 ADR 预警（${res.affectedAdrs.length} 篇）：`);
    for (const a of res.affectedAdrs) lines.push(`   · ${a.file} (命中依据: ${a.matchedBy})`);
  }
  for (const cmd of [res.suggestedVitestCommand, res.suggestedPytestCommand, res.suggestedGoTestCommand, res.suggestedCargoTestCommand].filter(Boolean)) {
    lines.push(`\n建议提交前联跑单测：${cmd}`);
  }
  for (const fc of res.suggestedFixtureCommands || []) lines.push(`建议提交前联跑夹具：${fc}`);
}

function irFormatImpactReportText(res, opts = {}) {
  if (res.status === 'clean_worktree') {
    return `=== 改后影响面与残留审计（git diff ${res.baseRef || 'HEAD'}） ===\n工作区干净，未检出未提交变更文件。`;
  }
  const isGeneric = opts?.adapterId === undefined || opts?.adapterId === 'generic';
  const title = opts?.reportTitle || (res.diffMode ? `改后影响面与残留审计（git diff ${res.baseRef || 'HEAD'}）` : '跨文件符号、CBM 图谱与路由影响面雷达');
  const allCmds = irCollectAllCommands(res);
  const totalTestFiles = new Set([
    ...(res.affectedTests || []),
    ...(res.transitiveTests || []),
    ...(res.multiHopTests || [])
  ].map((t) => t.file)).size;
  const riskTag = res.hubRisk?.level === 'high' ? ` | 风险: HIGH ${res.hubRisk.tag}` : '';
  const lines = [
    `=== ${title}（提取锚点 ${res.extractedAnchorCount} 个，耗时 ${res.durationMs}ms） ===`,
    `摘要：目标 ${res.targets.length} | 生产波及 ${res.affectedProdFiles.length} | 精准单测 ${totalTestFiles} | 残留预警 ${(res.residualWarnings || []).length}${riskTag}`
  ];
  if (res.hubRisk?.level === 'high') lines.push(`⚠️ ${res.hubRisk.tag} ${res.hubRisk.advice}`);
  if (allCmds.length > 0) lines.push(`优先跑测：${allCmds.join(' && ')}`);
  if (!isGeneric) {
    lines.push(`本卡归属契约：${res.selfContracts.join(', ') || '（字面量锚点查询）'} | 跨卡波及契约：${res.crossContractIds.join(', ') || '无'}`);
  }
  let sec = 0;
  if (res.residualWarnings?.length > 0) {
    lines.push(`\n${++sec}. ⚠️ 改后残留 / 签名变更审计预警（${res.residualWarnings.length} 项）：`);
    for (const w of res.residualWarnings) {
      const tag = w.kind === 'dangling_removed_symbol' ? '[dangling]' : '[sig-change]';
      const refText = w.references.map((r) => `${r.file}:L${r.line}`).join(', ');
      lines.push(`   · ${tag} ${w.symbol} (原定义: ${w.definedIn}) → 仍有 ${w.totalReferences} 处外部引用: ${refText}`);
    }
  }
  lines.push(`\n${++sec}. 直连引用单测与夹具（${res.affectedTests.length} 个，完整无截断）：`);
  if (res.affectedTests.length === 0) lines.push('   （未检出字面量直连单测）');
  for (const t of res.affectedTests) lines.push(`   · ${t.file} [${irFormatHitList(t.hits)}]`);
  if (res.transitiveTests.length > 0) {
    lines.push(`\n${++sec}. 1-Hop 生产模块覆盖单测（自动推导推荐回归 ${res.transitiveTests.length} 个，完整无截断）：`);
    for (const t of res.transitiveTests) lines.push(`   · ${t.file} [${irFormatHitList(t.hits)}]`);
  }
  if (res.multiHopTests?.length > 0) lines.push('', ...formatMultiHopSectionLines(res.multiHopTests, ++sec));
  irAppendImpactProdAndAdrs(lines, res, sec, isGeneric);
  lines.push(
    `\n--- [Tail Summary] 生产波及 ${res.affectedProdFiles.length} | 精准单测 ${totalTestFiles} | 残留预警 ${(res.residualWarnings || []).length}${riskTag} | 命令: ${allCmds.join(' && ') || '无'} ---`
  );
  return lines.join('\n');
}

export function cmdImpact(projectRoot, opts = {}) {
  const budgetOpt = parseBudgetOption(opts.budget);
  if (!budgetOpt.ok) return { exitCode: 3, stderr: budgetOpt.stderr };
  const res = analyzeImpactRadar(projectRoot, Array.isArray(opts.targets) ? opts.targets : [], opts);
  if (res.exitCode !== 0) return { exitCode: res.exitCode, stderr: res.error };
  if (opts.json) return { exitCode: 0, impact: res, stdout: JSON.stringify(res, null, 2) };
  const cliPrefix = opts?.cliPrefix || 'zoom-cockpit';
  const expandHint = opts.diff
    ? `${cliPrefix} impact --diff${opts.baseRef ? ` --base-ref ${opts.baseRef}` : ''}`
    : `${cliPrefix} impact ${(opts.targets || []).join(' ')}`.trim();
  const view = finalizeCliTextView(irFormatImpactReportText(res, opts), budgetOpt.value, expandHint);
  if (!view.ok) return { exitCode: view.exitCode, stderr: view.stderr };
  return { exitCode: 0, impact: res, stdout: view.stdout };
}
