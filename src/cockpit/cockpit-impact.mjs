import { basename } from 'node:path';
import { analyzeImpactRadar, cmdImpact, getLastCbmDiagnostic, openCbmGraphHandle, parseBudgetOption } from '../core/index.mjs';
import { compactResponse, packCompactResults } from './cockpit-compact.mjs';

function reference(file, kind, relation, hit) {
  return {
    kind, file, relation,
    evidence: { type: hit.kind, token: hit.token, ...(!hit.kind.startsWith('cbm-') ? { line: hit.line } : {}) }
  };
}

function matchesOriginName({ file, path }) {
  const module = basename(path[0]).replace(/\.[^.]+$/, '').replace(/^_+/, '');
  const test = basename(file).replace(/\.[^.]+$/, '').replace(/^test_/i, '').replace(/(?:[._-](?:test|spec))$/i, '');
  return module === test;
}

function impactRows(impact) {
  const production = impact.affectedProdFiles.map(({ file, hits }) => reference(file, 'production', 'reference', hits[0]));
  const tests = new Map();
  for (const { file, hits } of impact.affectedTests) tests.set(file, reference(file, 'test', 'direct', hits[0]));
  const graphTests = impact.multiHopTests.slice().sort((a, b) => a.hops - b.hops
    || Number(matchesOriginName(b)) - Number(matchesOriginName(a))
    || Number(Boolean(a.testCall)) - Number(Boolean(b.testCall))
    || a.file.localeCompare(b.file));
  for (const { file, hops, path, testCall } of graphTests) {
    if (!tests.has(file)) tests.set(file, {
      kind: 'test', file, relation: testCall ? 'test_call_path' : 'reverse_import', hops, path,
      ...(testCall ? { evidence: { type: 'cbm-call', token: testCall } } : {})
    });
  }
  for (const { file, hits } of impact.transitiveTests) {
    if (!tests.has(file)) tests.set(file, reference(file, 'test', 'inferred', hits[0]));
  }
  const checks = [...tests.values()];
  // Give a small response room for one caller and one way to check it.
  const results = [];
  for (let i = 0; i < Math.max(production.length, checks.length); i++) {
    if (production[i]) results.push(production[i]);
    if (checks[i]) results.push(checks[i]);
  }
  for (const command of [impact.suggestedVitestCommand, impact.suggestedPytestCommand, impact.suggestedGoTestCommand,
    impact.suggestedCargoTestCommand, ...impact.suggestedFixtureCommands]) {
    if (command) results.push({ kind: 'command', command });
  }
  return { results, production: production.length, tests: checks.length };
}

export function cmdCockpitImpact(root, opts = {}) {
  if (opts.compact === undefined || opts.compact === false) return cmdImpact(root, opts);
  if (opts.compact !== true) return { exitCode: 3, stderr: '--compact must be boolean' };
  const budgetOpt = parseBudgetOption(opts.budget);
  if (!budgetOpt.ok) return { exitCode: 3, stderr: budgetOpt.stderr };
  const targets = Array.isArray(opts.targets) ? opts.targets : [];
  if (targets.length === 0 && !opts.diff) return cmdImpact(root, opts);
  const budget = budgetOpt.value ?? 4000;
  const handle = openCbmGraphHandle(root, { timeoutMs: 8000 });
  const impact = analyzeImpactRadar(root, targets, { ...opts, handle, includeTestCalls: true });
  if (impact.exitCode !== 0) return { exitCode: impact.exitCode, stderr: impact.error };
  const degradedReason = !handle ? (getLastCbmDiagnostic()?.reason || undefined) : undefined;
  if (impact.status === 'clean_worktree') {
    const cleanRes = compactResponse({
      status: 'clean_worktree',
      index: handle ? 'available' : 'unavailable',
      ...(degradedReason ? { degradedReason } : {}),
      production: 0,
      tests: 0,
      results: [],
      omitted: 0
    }, budget);
    return { ...cleanRes, impact };
  }
  const { results, production, tests } = impactRows(impact);
  const fields = {
    status: results.length ? 'ok' : 'no_matches',
    index: handle ? 'available' : 'unavailable',
    ...(degradedReason ? { degradedReason } : {}),
    production,
    tests,
    ...(impact.hubRisk?.level === 'high' ? { hubRisk: impact.hubRisk } : {}),
    ...(impact.residualWarnings?.length ? { residualWarnings: impact.residualWarnings } : {})
  };
  const rendered = results.length
    ? packCompactResults(results, budget, fields)
    : compactResponse({ ...fields, results: [], omitted: 0 }, budget);
  return { ...rendered, impact };
}
