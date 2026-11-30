// DeepSeek Harness (DSH) 原生工具与随包 Skill 组装器（<= 280 行）
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { estimateTokens } from './core/index.mjs';
import { createGenericCockpitAdapter } from './cockpit/adapter-protocol.mjs';
import { cmdBrief, cmdZoom } from './cockpit/cockpit-commands.mjs';
import { cmdLocateAsync } from './cockpit/cockpit-locate.mjs';
import { cmdCockpitImpact } from './cockpit/cockpit-impact.mjs';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(PKG_ROOT, 'skills', 'zoom-cockpit');
const SKILL_MD_PATH = join(SKILL_DIR, 'SKILL.md');

class FallbackToolArgsError extends Error {
  constructor(issues = []) {
    const list = Array.isArray(issues) ? issues : [String(issues)];
    super(list.join('; ') || 'Invalid tool arguments');
    this.name = 'ToolArgsError';
    this.code = 'TOOL_ARGS_INVALID';
    this.issues = list;
  }
}

export async function loadDshToolHelpers() {
  try {
    return await import('@deepseek-ai/dsh-tools');
  } catch { /* try running DSH installation */ }
  const bases = [
    process.argv[1],
    process.env.DSH_CLI_ENTRY,
    process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'cli.js') : undefined,
    join(homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'cli.js'),
    join(homedir(), '.local', 'share', 'pnpm', 'global', '5', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'cli.js')
  ].filter(Boolean);
  for (const base of bases) {
    try {
      const resolved = createRequire(base).resolve('@deepseek-ai/dsh-tools');
      return await import(pathToFileURL(resolved).href);
    } catch { /* next candidate */ }
  }
  return {
    defineTool: (spec) => spec,
    ToolArgsError: FallbackToolArgsError
  };
}

export function loadBundledSkillRegistration() {
  if (!existsSync(SKILL_MD_PATH)) return null;
  const raw = readFileSync(SKILL_MD_PATH, 'utf8').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) return null;
  const body = m[2].trim();
  const descMatch = m[1].match(/description:\s*>-\n((?:  .+\n?)+)/);
  const whenMatch = m[1].match(/whenToUse:\s*>-\n((?:  .+\n?)+)/);
  const fold = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
  return {
    name: 'zoom-cockpit',
    description: descMatch ? fold(descMatch[1]) : 'Three-step codebase knowledge graph navigation.',
    ...(whenMatch ? { whenToUse: fold(whenMatch[1]) } : {}),
    content: body,
    source: 'bundled',
    path: SKILL_MD_PATH,
    resourceBase: { kind: 'directory', path: SKILL_DIR }
  };
}

async function resolveSessionRepoRoot(ctx, exec, requestedRoot, ToolArgsError) {
  exec?.signal?.throwIfAborted?.();
  const sessionCwd = await ctx.workingDirectory.ensure(exec?.agent, exec?.signal);
  const target = (typeof requestedRoot === 'string' && requestedRoot.trim() !== '')
    ? (isAbsolute(requestedRoot) ? resolve(requestedRoot) : resolve(sessionCwd, requestedRoot))
    : resolve(sessionCwd);
  if (!existsSync(target)) {
    throw new ToolArgsError([`Repository root does not exist: ${target}`]);
  }
  return target;
}

function checkOptionalPosInt(val, fieldName, ToolArgsError) {
  if (val === undefined) return undefined;
  if (!Number.isInteger(val) || val < 1) {
    throw new ToolArgsError([`${fieldName} must be a positive integer`]);
  }
  return val;
}

function buildDshAdapter() {
  return createGenericCockpitAdapter({
    cliPrefix: 'zoom-cockpit',
    mcpServerName: 'zoom-cockpit',
    mcpToolPrefix: 'cockpit_',
    brandName: 'ZoomCockpit'
  });
}

export function createZoomCockpitDshTools(ctx, { defineTool, ToolArgsError }) {
  const adapter = buildDshAdapter();
  const renderView = (_args, value) => [{ type: 'text', text: value.view }];

  const briefTool = defineTool({
    name: 'cockpit_brief',
    description: 'Generate the Zoom-0 global topology overview of a repository: language distribution, top-level directory module groups, test suite count, and Kneedle load-bearing cross-module hub functions.',
    parameters: {
      focus: { type: 'string', description: 'Optional focus files (comma-separated relative paths) or task description to generate a personalized focus subgraph.' },
      budget: { type: 'number', description: 'Optional positive integer token budget cap.' },
      root: { type: 'string', description: 'Optional repository directory (absolute or relative to workspace).' }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          root: { type: 'string', required: true },
          tokens: { type: 'number', required: true },
          view: { type: 'string', required: true }
        }
      },
      render: renderView
    },
    isConcurrencySafe: () => true,
    presentCall: () => ({ card: 'generic', title: 'cockpit_brief', kind: 'search' }),
    async execute(args, exec) {
      const budget = checkOptionalPosInt(args.budget, 'budget', ToolArgsError);
      const root = await resolveSessionRepoRoot(ctx, exec, args.root, ToolArgsError);
      const res = cmdBrief(root, { adapter, budget, focus: typeof args.focus === 'string' && args.focus.trim() ? args.focus.trim() : undefined });
      const view = res.stdout || res.stderr || 'brief failed';
      return { ok: res.exitCode === 0, root, tokens: estimateTokens(view), view };
    }
  });

  const locateTool = defineTool({
    name: 'cockpit_locate',
    description: 'Locate relevant source files and cross-file dependencies for a task description. Use direct search for exact literals.',
    parameters: {
      query: { type: 'string', required: true, description: 'Task description, stack trace, feature symptom, or symbol keywords.' },
      budget: { type: 'number', description: 'Optional positive integer token budget (default 4000).' },
      k: { type: 'number', description: 'Optional max ranked candidates to return (default 15).' },
      compact: { type: 'boolean', description: 'Return budgeted JSON candidates without embedded file skeletons.' },
      anchor: { type: 'string', description: 'With compact, limit candidates to dependencies of a known repository-relative file.' },
      anchorMode: { type: 'string', description: 'Anchor traversal mode: outgoing (default) or both.' },
      intent: { type: 'string', description: 'Optional intent route: auto, explore, test, impact, or trace.' },
      changed: { type: 'array', items: { type: 'string' }, description: 'Optional modified file paths to fuse downstream callers and tests.' },
      withSymbols: { type: 'boolean', description: 'With compact, attach top-3 query-ranked symbols and [startLine, endLine] spans.' },
      excludeSeen: { type: 'array', items: { type: 'string' }, description: 'Optional seen relative file paths to partition behind unseen candidates.' },
      includeTests: { type: 'boolean', description: 'Include test files in candidate pool.' },
      rerank: { type: 'boolean', description: 'Optional HTTP /v1/rerank cross-encoder second-stage RRF.' },
      rerankTop: { type: 'number', description: 'Optional candidate pool size for reranker (default 50).' },
      root: { type: 'string', description: 'Optional repository directory (absolute or relative to workspace).' }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          root: { type: 'string', required: true },
          tokens: { type: 'number', required: true },
          results: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string', required: true },
                score: { type: 'number', required: true },
                group: { type: 'string', required: true },
                reason: { type: 'string', required: true }
              }
            }
          },
          view: { type: 'string', required: true }
        }
      },
      render: renderView
    },
    isConcurrencySafe: () => true,
    presentCall: (args) => ({ card: 'generic', title: `cockpit_locate: ${args?.query || ''}`, kind: 'search' }),
    async execute(args, exec) {
      if (typeof args.query !== 'string' || args.query.trim() === '') {
        throw new ToolArgsError(['query must be a non-empty string']);
      }
      const budget = checkOptionalPosInt(args.budget, 'budget', ToolArgsError);
      const k = checkOptionalPosInt(args.k, 'k', ToolArgsError);
      const rerankTop = checkOptionalPosInt(args.rerankTop, 'rerankTop', ToolArgsError);
      const root = await resolveSessionRepoRoot(ctx, exec, args.root, ToolArgsError);
      const res = await cmdLocateAsync(root, {
        adapter,
        query: args.query,
        budget,
        k,
        compact: args.compact,
        anchor: args.anchor,
        anchorMode: args.anchorMode,
        intent: args.intent,
        changed: args.changed,
        withSymbols: args.withSymbols,
        excludeSeen: args.excludeSeen,
        includeTests: args.includeTests,
        rerank: args.rerank,
        rerankTop
      });
      const view = res.stdout || res.stderr || 'locate failed';
      const items = (res.results || []).map((r) => ({ file: r.file, score: r.score, group: r.contract, reason: r.reason }));
      return { ok: res.exitCode === 0, root, tokens: res.tokens ?? estimateTokens(view), results: items, view };
    }
  });

  const zoomTool = defineTool({
    name: 'cockpit_zoom',
    description: 'Zoom into directory groups (01..N, tests, rules, all), compressed file skeletons (skeleton: true), 2-hop inbound/outbound symbol call chains, or bounded line-numbered source slices (source: true, e.g. "src/foo.ts:20-80").',
    parameters: {
      targets: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: 'One or more group IDs, relative file paths (with optional :start-end), or symbol names.'
      },
      skeleton: { type: 'boolean', description: 'Return high-compression file skeleton (imports + top-level signatures + line spans).' },
      source: { type: 'boolean', description: 'Return bounded raw source lines (takes precedence over skeleton).' },
      compact: { type: 'boolean', description: 'Return JSON source ranges, or symbol coordinates for a one-file skeleton.' },
      symbol: { type: 'string', description: 'Filter a compact file skeleton, or read a unique exact symbol from a compact source target.' },
      expectedSha256: { type: 'string', description: 'Optional prior SHA-256 fingerprint for one compact source target.' },
      evidence: { type: 'boolean', description: 'Return evidence IDs with compact source ranges.' },
      priorEvidenceId: { type: 'string', description: 'Validate one retained range. An unchanged result omits source.' },
      relocateIdentical: { type: 'boolean', description: 'Recover the coordinates of a unique identical source slice in the same file.' },
      recoverSymbol: { type: 'string', description: 'Recover stale evidence using an exact symbol in the same file.' },
      budget: { type: 'number', description: 'Optional positive integer token budget cap.' },
      root: { type: 'string', description: 'Optional repository directory (absolute or relative to workspace).' }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          root: { type: 'string', required: true },
          tokens: { type: 'number', required: true },
          view: { type: 'string', required: true }
        }
      },
      render: renderView
    },
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: `cockpit_zoom: ${(args?.targets || []).join(', ')}`,
      kind: args?.source ? 'read' : 'search'
    }),
    async execute(args, exec) {
      const targets = (args.targets || []).filter((t) => typeof t === 'string' && t.trim() !== '');
      if (targets.length === 0) throw new ToolArgsError(['targets must contain at least one non-empty target']);
      const budget = checkOptionalPosInt(args.budget, 'budget', ToolArgsError);
      const root = await resolveSessionRepoRoot(ctx, exec, args.root, ToolArgsError);
      const res = cmdZoom(root, {
        adapter, targets, skeleton: Boolean(args.skeleton), source: Boolean(args.source), compact: args.compact,
        expectedSha256: args.expectedSha256, symbol: args.symbol, evidence: args.evidence,
        priorEvidenceId: args.priorEvidenceId, recoverSymbol: args.recoverSymbol, relocateIdentical: args.relocateIdentical, budget
      });
      const view = res.stdout ? (res.stderr && !res.stdout.includes(res.stderr.split('\n')[0]) ? `${res.stdout}\n${res.stderr}` : res.stdout) : (res.stderr || 'zoom failed');
      return { ok: res.exitCode === 0, root, tokens: estimateTokens(view), view };
    }
  });

  const impactTool = defineTool({
    name: 'cockpit_impact',
    description: 'Analyze downstream blast radius before or after editing a file, symbol, route, or config: finds direct callers, 1-hop transitive tests, <=3-hop reverse-import tests, and suggested test runner commands.',
    parameters: {
      targets: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: 'Modified relative file paths, exported symbol names, or API routes.'
      },
      compact: { type: 'boolean', description: 'Return budgeted paths, evidence, and test commands as JSON.' },
      budget: { type: 'number', description: 'Optional positive integer token budget cap.' },
      root: { type: 'string', description: 'Optional repository directory (absolute or relative to workspace).' }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          root: { type: 'string', required: true },
          tokens: { type: 'number', required: true },
          affectedProdCount: { type: 'number', required: true },
          affectedTestCount: { type: 'number', required: true },
          suggestedCommands: { type: 'array', required: true, items: { type: 'string' } },
          view: { type: 'string', required: true }
        }
      },
      render: renderView
    },
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: `cockpit_impact: ${(args?.targets || []).join(', ')}`,
      kind: 'search'
    }),
    async execute(args, exec) {
      const targets = (args.targets || []).filter((t) => typeof t === 'string' && t.trim() !== '');
      if (targets.length === 0) throw new ToolArgsError(['targets must contain at least one non-empty target']);
      const budget = checkOptionalPosInt(args.budget, 'budget', ToolArgsError);
      const root = await resolveSessionRepoRoot(ctx, exec, args.root, ToolArgsError);
      const res = cmdCockpitImpact(root, { targets, budget, compact: args.compact, adapterId: adapter.id, cliPrefix: adapter.cliPrefix });
      const view = res.stdout || res.stderr || 'impact failed';
      const imp = res.impact || {};
      const cmds = [imp.suggestedVitestCommand, imp.suggestedPytestCommand, imp.suggestedGoTestCommand, imp.suggestedCargoTestCommand, ...(imp.suggestedFixtureCommands || [])].filter(Boolean);
      const testTotal = (imp.affectedTests?.length || 0) + (imp.transitiveTests?.length || 0) + (imp.multiHopTests?.length || 0);
      return {
        ok: res.exitCode === 0,
        root,
        tokens: estimateTokens(view),
        affectedProdCount: imp.affectedProdFiles?.length || 0,
        affectedTestCount: testTotal,
        suggestedCommands: args.compact ? [] : cmds,
        view
      };
    }
  });

  return [briefTool, locateTool, zoomTool, impactTool];
}
