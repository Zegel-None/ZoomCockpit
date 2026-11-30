// Precision-First AST Context Packer ("精度大于节约"):
// Expands complete target function/method bodies + file imports + enclosing class field state + 1-hop coupled contracts,
// folding only unrelated sibling methods into exact coordinate summaries.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { extractLightweightSymbolSpans } from './sqlite-fts-engine.mjs';
import { estimateTokens } from './cbm-rank-terms.mjs';
import { openCbmGraphHandle } from './cockpit-cbm.mjs';
import { rankFileSymbols } from './cbm-rank.mjs';

const MAX_CONTEXT_FILE_BYTES = 524288;
const MAX_SINGLE_SYMBOL_LINES = 180;

function readSafeLines(projectRoot, relFile) {
  if (!projectRoot || !relFile) return null;
  const abs = join(projectRoot, relFile);
  try {
    const st = statSync(abs);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_CONTEXT_FILE_BYTES) return null;
    return readFileSync(abs, 'utf8').split(/\r?\n/);
  } catch {
    return null;
  }
}

function loadAllFileSpans(projectRoot, relFile, lines, handle) {
  if (handle?.db && handle?.project) {
    try {
      const rows = handle.db.prepare(
        "SELECT name, label, qualified_name, start_line, end_line, properties FROM nodes WHERE project = ? AND file_path = ? AND label IN ('Function', 'Method', 'Class', 'Struct', 'Interface', 'Type', 'Trait', 'Enum') ORDER BY start_line ASC, id ASC"
      ).all(handle.project, relFile);
      if (rows.length > 0) {
        return rows.map((r) => {
          let sig = '';
          try { sig = JSON.parse(r.properties || '{}').signature || ''; } catch { sig = ''; }
          return {
            name: String(r.name || ''),
            label: String(r.label || 'Function'),
            qn: String(r.qualified_name || r.name || ''),
            signature: sig,
            startLine: Math.max(1, Number(r.start_line || 1)),
            endLine: Math.max(1, Number(r.end_line || r.start_line || 1))
          };
        });
      }
    } catch { /* fallback to lightweight spans */ }
  }
  return extractLightweightSymbolSpans(lines).map((s) => ({ ...s, signature: '' }));
}

function collectTopImportWindow(lines, firstSymLine) {
  const limit = Math.min(lines.length, Math.max(25, firstSymLine > 1 ? firstSymLine - 1 : 40), 60);
  const picked = [];
  for (let i = 0; i < limit; i++) {
    const t = lines[i].trim();
    if (
      /^(?:import\b|from\s+\S+\s+import\b|export\s+(?:\*|\{)|const\s+.+=\s*require\(|use\s+|package\s+|#include\b)/.test(t)
    ) {
      picked.push(`L${i + 1}: ${lines[i]}`);
      if (picked.length >= 18) break;
    }
  }
  return picked;
}

function expandLeadingDecoratorsAndDocs(lines, startLine) {
  let s = Math.max(1, startLine);
  while (s > 1) {
    const prev = (lines[s - 2] || '').trim();
    if (prev.startsWith('@') || prev.startsWith('//') || prev.startsWith('#') || prev.startsWith('*') || prev.startsWith('/*') || prev.endsWith('*/')) {
      s--;
      if (startLine - s >= 8) break;
    } else {
      break;
    }
  }
  return s;
}

function buildOneFilePrecisionBlock(projectRoot, relFile, query, {
  handle,
  functionsByFile,
  pprSymbolsByFile,
  maxTargetSymbols = 2
} = {}) {
  const lines = readSafeLines(projectRoot, relFile);
  if (!lines || lines.length === 0) return null;

  const allSpans = loadAllFileSpans(projectRoot, relFile, lines, handle);
  const rankedSyms = rankFileSymbols(projectRoot, relFile, query, {
    handle,
    functionsByFile,
    pprSymbolsByFile,
    limit: maxTargetSymbols + 2
  });

  const nonClassTargets = rankedSyms.filter((s) => s.label !== 'Class');
  const chosenTargets = (nonClassTargets.length > 0 ? nonClassTargets : rankedSyms).slice(0, maxTargetSymbols);

  // Small files (<= 90 lines): deliver full file directly with zero loss
  if (lines.length <= 90 || (chosenTargets.length === 0 && allSpans.length === 0)) {
    const cap = Math.min(lines.length, 90);
    const body = [];
    for (let ln = 1; ln <= cap; ln++) body.push(`L${ln}: ${lines[ln - 1]}`);
    if (lines.length > cap) body.push(`// ... [remaining L${cap + 1}-L${lines.length}; run zoom ${relFile}:${cap + 1}-${lines.length} --source]`);
    return {
      file: relFile,
      totalLines: lines.length,
      expandedSymbols: chosenTargets.map((s) => ({ name: s.name, startLine: s.startLine, endLine: s.endLine })),
      foldedSiblings: 0,
      content: [`=== [Target File] ${relFile} (${lines.length} lines) ===`, ...body].join('\n')
    };
  }

  const firstSymLine = allSpans[0]?.startLine || 40;
  const imports = collectTopImportWindow(lines, firstSymLine);
  const sections = [`=== [Precision AST Context] ${relFile} (total ${lines.length} lines) ===`];
  if (imports.length > 0) {
    sections.push('--- Imports & Module Dependencies ---', ...imports);
  }

  const expandedRanges = [];
  const usedClassHeaders = new Set();

  for (const sym of chosenTargets) {
    const enclosingClass = allSpans.find((c) => (
      (c.label === 'Class' || c.label === 'Struct' || c.label === 'Interface' || c.label === 'Trait')
      && c.startLine <= sym.startLine && c.endLine >= sym.endLine && c.name !== sym.name
    ));

    if (enclosingClass && !usedClassHeaders.has(enclosingClass.startLine)) {
      usedClassHeaders.add(enclosingClass.startLine);
      const firstMember = allSpans.find((m) => m.startLine > enclosingClass.startLine && m.endLine <= enclosingClass.endLine);
      const clsHeadEnd = Math.min(
        enclosingClass.endLine,
        firstMember ? Math.max(enclosingClass.startLine, firstMember.startLine - 1) : enclosingClass.startLine + 24,
        enclosingClass.startLine + 30
      );
      const clsLines = [];
      for (let ln = enclosingClass.startLine; ln <= clsHeadEnd; ln++) {
        clsLines.push(`L${ln}: ${lines[ln - 1]}`);
      }
      sections.push(`--- Enclosing ${enclosingClass.label} ${enclosingClass.name} State & Header (L${enclosingClass.startLine}-L${clsHeadEnd}) ---`, ...clsLines);
    }

    const sLine = expandLeadingDecoratorsAndDocs(lines, sym.startLine);
    const rawEnd = Math.max(sym.startLine, Math.min(lines.length, sym.endLine || sym.startLine + 40));
    const eLine = Math.min(rawEnd, sLine + MAX_SINGLE_SYMBOL_LINES - 1);
    expandedRanges.push([sLine, eLine]);

    const symLines = [];
    for (let ln = sLine; ln <= eLine; ln++) {
      symLines.push(`L${ln}: ${lines[ln - 1]}`);
    }
    if (rawEnd > eLine) {
      symLines.push(`// ... [continues L${eLine + 1}-L${rawEnd}; run zoom ${relFile}:${eLine + 1}-${rawEnd} --source]`);
    }
    sections.push(`--- Unabridged Target [${sym.label}] ${sym.qn || sym.name} (L${sLine}-L${rawEnd}) ---`, ...symLines);
  }

  // Summarize folded sibling methods so the agent has exact coordinates without wasting tokens on unrelated method bodies
  const folded = allSpans.filter((sp) => (
    sp.label !== 'Class'
    && !expandedRanges.some(([s, e]) => sp.startLine >= s && sp.startLine <= e)
  ));
  if (folded.length > 0) {
    const preview = folded.slice(0, 12).map((sp) => `${sp.name}[L${sp.startLine}-L${sp.endLine}]`).join(', ');
    const more = folded.length > 12 ? ` (+${folded.length - 12} more)` : '';
    sections.push(`--- Folded Unrelated Sibling Symbols (${folded.length}): ${preview}${more} ---`);
  }

  return {
    file: relFile,
    totalLines: lines.length,
    expandedSymbols: chosenTargets.map((s) => ({ name: s.name, qn: s.qn, startLine: s.startLine, endLine: s.endLine })),
    foldedSiblings: folded.length,
    content: sections.join('\n')
  };
}

function buildCompanionContractSummary(projectRoot, companionItem, handle) {
  const lines = readSafeLines(projectRoot, companionItem.file);
  if (!lines) return null;
  const spans = loadAllFileSpans(projectRoot, companionItem.file, lines, handle);
  const sigLines = spans.slice(0, 8).map((sp) => {
    const rawDecl = (lines[sp.startLine - 1] || '').trim().slice(0, 120);
    return `  L${sp.startLine}-L${sp.endLine}: ${rawDecl}`;
  });
  if (sigLines.length === 0) {
    for (let i = 0; i < Math.min(lines.length, 10); i++) {
      if (lines[i].trim()) sigLines.push(`  L${i + 1}: ${lines[i].slice(0, 120)}`);
    }
  }
  const viaTag = companionItem.via ? ` (${companionItem.via.type} <-> ${companionItem.via.from})` : '';
  return `• Companion Contract: ${companionItem.file}${viaTag}\n${sigLines.join('\n')}`;
}

/**
 * Builds a precision-first AST context pack for the top localized modules + 1-hop coupled contracts.
 */
export function buildPrecisionContextPack(projectRoot, query, rankedSlice, {
  handle = undefined,
  functionsByFile = null,
  pprSymbolsByFile = null,
  maxPrimaryFiles = 3,
  maxCompanionFiles = 3,
  tokenBudget = 4000
} = {}) {
  if (!projectRoot || !existsSync(projectRoot) || !Array.isArray(rankedSlice) || rankedSlice.length === 0) {
    return null;
  }
  const h = handle === undefined ? openCbmGraphHandle(projectRoot) : handle;
  const primary = rankedSlice.slice(0, maxPrimaryFiles);
  const companions = rankedSlice.slice(maxPrimaryFiles, maxPrimaryFiles + maxCompanionFiles);

  const blocks = [];
  const filesIncluded = [];
  let usedTokens = 0;

  for (let i = 0; i < primary.length; i++) {
    const block = buildOneFilePrecisionBlock(projectRoot, primary[i].file, query, {
      handle: h,
      functionsByFile,
      pprSymbolsByFile,
      maxTargetSymbols: i === 0 ? 3 : 2
    });
    if (!block) continue;
    const tok = estimateTokens(block.content);
    if (blocks.length > 0 && usedTokens + tok > tokenBudget) break;
    blocks.push(block.content);
    filesIncluded.push({
      file: block.file,
      role: 'primary_unabridged',
      expandedSymbols: block.expandedSymbols,
      foldedSiblings: block.foldedSiblings
    });
    usedTokens += tok;
  }

  const companionSummaries = [];
  for (const comp of companions) {
    const summary = buildCompanionContractSummary(projectRoot, comp, h);
    if (!summary) continue;
    const tok = estimateTokens(summary);
    if (usedTokens + tok > tokenBudget) break;
    companionSummaries.push(summary);
    filesIncluded.push({ file: comp.file, role: 'companion_contract' });
    usedTokens += tok;
  }
  if (companionSummaries.length > 0) {
    blocks.push(['=== [1-Hop Coupled Companion Contracts] ===', ...companionSummaries].join('\n'));
  }

  const rendered = blocks.join('\n\n');
  return {
    tokens: estimateTokens(rendered),
    files: filesIncluded,
    text: rendered
  };
}
