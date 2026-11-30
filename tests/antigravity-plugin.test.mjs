// Antigravity 原生插件清单、--require-root 多工作区守卫、一键安装卸载与内核宿主无关性契约测试
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ANTIGRAVITY_MCP_SERVER_KEY,
  ANTIGRAVITY_PLUGIN_NAME,
  checkAntigravityPluginStatus,
  closeAllCbmHandles,
  dispatchCockpitCommand,
  encodeMcpMessage,
  installAntigravityPlugin,
  resolveCbmBinary,
  runAntigravitySetup,
  startCockpitMcp,
  stripDshOnlySkillFields,
  uninstallAntigravityPlugin
} from '../src/index.mjs';
import { walk } from '../src/shared/fs-walk.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLYGLOT_ROOT = join(REPO_ROOT, 'bench', 'fixtures', 'polyglot-shop');
const FALLBACK_CBM = resolve(REPO_ROOT, '..', 'DoneGate', 'donegate-v4', 'workflows', '.deps', '_shared', '.bin', 'codebase-memory-mcp.exe');
if (!process.env.COCKPIT_CBM_BIN && resolveCbmBinary(REPO_ROOT) === null && existsSync(FALLBACK_CBM)) {
  process.env.COCKPIT_CBM_BIN = FALLBACK_CBM;
}

const ALLOWED_PLUGIN_JSON_KEYS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'author',
  'homepage',
  'repository',
  'suggestedPrompts',
  'disabled'
]);

afterAll(() => {
  closeAllCbmHandles();
});

describe('ZoomCockpit Antigravity Native Plugin & Multi-Workspace MCP Guard', () => {
  it('ships valid repo-root plugin.json, mcp_config.json (${PLUGIN_ROOT}), and rules/AGENTS.md', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const allowedRuntimeDeps = new Set(['@huggingface/transformers', 'onnxruntime-node']);
    for (const dep of Object.keys(pkg.dependencies || {})) {
      expect(allowedRuntimeDeps.has(dep)).toBe(true);
    }

    const pluginJson = JSON.parse(readFileSync(join(REPO_ROOT, 'plugin.json'), 'utf8'));
    expect(pluginJson.name).toBe(ANTIGRAVITY_PLUGIN_NAME);
    expect(pluginJson.version).toBe(pkg.version);
    for (const k of Object.keys(pluginJson)) {
      expect(ALLOWED_PLUGIN_JSON_KEYS.has(k)).toBe(true);
    }
    expect(existsSync(join(REPO_ROOT, pluginJson.logo))).toBe(true);
    expect(Array.isArray(pluginJson.suggestedPrompts)).toBe(true);
    expect(pluginJson.suggestedPrompts.length).toBeLessThanOrEqual(3);

    const mcpCfg = JSON.parse(readFileSync(join(REPO_ROOT, 'mcp_config.json'), 'utf8'));
    const srv = mcpCfg?.mcpServers?.[ANTIGRAVITY_MCP_SERVER_KEY];
    expect(srv?.command).toBe('node');
    expect(srv?.args).toEqual(['${PLUGIN_ROOT}/bin/zoom-cockpit.mjs', 'mcp', '--require-root']);

    const ruleText = readFileSync(join(REPO_ROOT, 'rules', 'AGENTS.md'), 'utf8');
    expect(ruleText.startsWith('---')).toBe(false);
    expect(ruleText).toContain('--require-root');
    expect(ruleText).toContain('zoom-cockpit_cockpit');
  });

  it('enforces --require-root in stdio MCP schema and tools/call execution', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks = [];
    stdout.on('data', (c) => chunks.push(Buffer.from(c)));

    const done = startCockpitMcp({
      root: REPO_ROOT,
      requireRoot: true,
      dispatchCommand: (argv, r) => dispatchCockpitCommand(argv, r),
      stdin,
      stdout
    });

    stdin.write(encodeMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'ndjson'));
    stdin.write(encodeMcpMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'brief', arguments: {} }
    }, 'ndjson'));
    stdin.write(encodeMcpMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'zoom', arguments: { root: POLYGLOT_ROOT, targets: ['services/checkout/replay-fence.ts:1-10'], source: true } }
    }, 'ndjson'));
    stdin.end();
    await done;

    const replies = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(replies).toHaveLength(3);

    const tools = replies[0].result.tools;
    for (const t of tools) {
      expect(t.inputSchema.required).toContain('root');
    }

    expect(replies[1].result.isError).toBe(true);
    expect(replies[1].result.content[0].text).toContain('--require-root');

    expect(replies[2].result.isError).toBeUndefined();
    expect(replies[2].result.content[0].text).toContain('acquireSlotFingerprint');
  });

  it('installs, checks, and safely uninstalls the Antigravity plugin bundle in an isolated config root', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-agy-plugin-'));
    const cacheDir = join(tmp, 'cbm-db');
    try {
      const before = checkAntigravityPluginStatus({ configRoot: tmp, repoRoot: REPO_ROOT });
      expect(before.installed).toBe(false);

      const res = installAntigravityPlugin({
        repoRoot: REPO_ROOT,
        configRoot: tmp,
        cbmCacheDir: cacheDir
      });
      expect(res.installed).toBe(true);
      expect(res.pluginDir).toBe(join(tmp, 'plugins', 'zoom-cockpit'));

      const after = checkAntigravityPluginStatus({ configRoot: tmp, repoRoot: REPO_ROOT });
      expect(after.installed).toBe(true);
      expect(after.manifestValid).toBe(true);
      expect(after.mcpEntryExists).toBe(true);
      expect(after.missing).toEqual([]);

      const installedSkill = readFileSync(join(res.pluginDir, 'skills', 'zoom-cockpit', 'SKILL.md'), 'utf8');
      expect(installedSkill).not.toContain('whenToUse:');
      expect(installedSkill).toContain('name: zoom-cockpit');

      const installedMcp = JSON.parse(readFileSync(join(res.pluginDir, 'mcp_config.json'), 'utf8'));
      const srv = installedMcp.mcpServers[ANTIGRAVITY_MCP_SERVER_KEY];
      expect(srv.args).toContain('--require-root');
      expect(srv.env.COCKPIT_CBM_CACHE_DIR).toBe(cacheDir.replace(/\\/g, '/'));

      const cliCheck = runAntigravitySetup(['--check', '--config-root', tmp, '--json'], { repoRoot: REPO_ROOT });
      expect(cliCheck.exitCode).toBe(0);
      expect(JSON.parse(cliCheck.stdout).installed).toBe(true);

      const uninst = uninstallAntigravityPlugin({ configRoot: tmp });
      expect(uninst.uninstalled).toBe(true);
      expect(existsSync(res.pluginDir)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('strips DSH-only whenToUse frontmatter without corrupting SKILL.md body', () => {
    const sample = '---\nname: zoom-cockpit\ndescription: demo\nwhenToUse: >-\n  line1\n  line2\n---\n\n# Body\n';
    const cleaned = stripDshOnlySkillFields(sample);
    expect(cleaned).toBe('---\nname: zoom-cockpit\ndescription: demo\n---\n\n# Body\n');
  });

  it('keeps src/core/ and src/cockpit/ 100% host-agnostic (no Antigravity coupling)', () => {
    const coreFiles = [
      ...walk(join(REPO_ROOT, 'src', 'core')).files,
      ...walk(join(REPO_ROOT, 'src', 'cockpit')).files
    ];
    expect(coreFiles.length).toBeGreaterThan(10);
    for (const abs of coreFiles) {
      const content = readFileSync(abs, 'utf8');
      expect(content.toLowerCase()).not.toContain('antigravity');
    }
  });
});
