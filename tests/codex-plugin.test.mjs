// OpenAI Codex Desktop / CLI 原生插件清单、安装卸载幂等性与内核宿主无关性契约测试
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CODEX_MARKETPLACE_NAME,
  CODEX_MCP_SERVER_KEY,
  CODEX_PLUGIN_NAME,
  checkCodexPluginStatus,
  installCodexPlugin,
  removeManagedBlock,
  runCodexSetup,
  uninstallCodexPlugin,
  upsertManagedBlock
} from '../src/index.mjs';
import { walk } from '../src/shared/fs-walk.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('ZoomCockpit Codex Desktop / CLI Native Plugin', () => {
  it('ships valid .codex-plugin/plugin.json, .mcp.json, .agents/plugins/marketplace.json, and openai.yaml', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const allowedRuntimeDeps = new Set(['@huggingface/transformers', 'onnxruntime-node']);
    for (const dep of Object.keys(pkg.dependencies || {})) {
      expect(allowedRuntimeDeps.has(dep)).toBe(true);
    }

    const pluginJson = JSON.parse(readFileSync(join(REPO_ROOT, '.codex-plugin', 'plugin.json'), 'utf8'));
    expect(pluginJson.name).toBe(CODEX_PLUGIN_NAME);
    expect(pluginJson.version).toBe(pkg.version);
    expect(pluginJson.skills).toBe('./skills/');
    expect(pluginJson.mcpServers).toBe('./.mcp.json');
    expect(existsSync(join(REPO_ROOT, pluginJson.interface.logo))).toBe(true);
    expect(existsSync(join(REPO_ROOT, pluginJson.interface.composerIcon))).toBe(true);

    const mcpJson = JSON.parse(readFileSync(join(REPO_ROOT, '.mcp.json'), 'utf8'));
    const srv = mcpJson?.mcpServers?.[CODEX_MCP_SERVER_KEY];
    expect(srv?.command).toBe('node');
    expect(srv?.args).toEqual(['./bin/zoom-cockpit.mjs', 'mcp', '--require-root']);
    expect(srv?.cwd).toBe('.');

    const mpJson = JSON.parse(readFileSync(join(REPO_ROOT, '.agents', 'plugins', 'marketplace.json'), 'utf8'));
    expect(mpJson.name).toBe(CODEX_MARKETPLACE_NAME);
    expect(mpJson.plugins.some((p) => p.name === CODEX_PLUGIN_NAME && p.source?.path === './')).toBe(true);

    const openaiYaml = readFileSync(join(REPO_ROOT, 'skills', 'zoom-cockpit', 'agents', 'openai.yaml'), 'utf8');
    expect(openaiYaml).toContain('$zoom-cockpit');
    expect(openaiYaml).toContain('allow_implicit_invocation: true');
    expect(existsSync(join(REPO_ROOT, 'skills', 'zoom-cockpit', 'assets', 'logo.svg'))).toBe(true);
  });

  it('installs, checks, and uninstalls cleanly in config mode while preserving user config.toml and AGENTS.md', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-codex-home-'));
    const cacheDir = join(tmp, 'cbm-db');
    try {
      const cfgPath = join(tmp, 'config.toml');
      const agentsPath = join(tmp, 'AGENTS.md');
      writeFileSync(cfgPath, 'model = "gpt-test"\n\n[mcp_servers.other]\ncommand = "echo"\n', 'utf8');
      writeFileSync(agentsPath, '# Existing User Rule\n\nKeep this untouched.\n', 'utf8');

      const before = checkCodexPluginStatus({ codexHome: tmp, repoRoot: REPO_ROOT });
      expect(before.installed).toBe(false);

      const res = installCodexPlugin({
        repoRoot: REPO_ROOT,
        codexHome: tmp,
        cbmCacheDir: cacheDir,
        mode: 'config'
      });
      expect(res.installed).toBe(true);
      expect(res.mode).toBe('config-toml');

      // Idempotent second install does not duplicate managed blocks
      installCodexPlugin({
        repoRoot: REPO_ROOT,
        codexHome: tmp,
        cbmCacheDir: cacheDir,
        mode: 'config'
      });

      const cfgAfter = readFileSync(cfgPath, 'utf8');
      expect(cfgAfter).toContain('model = "gpt-test"');
      expect(cfgAfter).toContain('[mcp_servers.other]');
      expect(cfgAfter.match(/\[mcp_servers\.zoom_cockpit\]/g)).toHaveLength(1);
      expect(cfgAfter).toContain('--require-root');

      const agentsAfter = readFileSync(agentsPath, 'utf8');
      expect(agentsAfter).toContain('# Existing User Rule');
      expect(agentsAfter.match(/<!-- zoom-cockpit:start -->/g)).toHaveLength(1);

      const skillPath = join(tmp, 'skills', 'zoom-cockpit', 'SKILL.md');
      expect(existsSync(skillPath)).toBe(true);
      expect(readFileSync(skillPath, 'utf8')).not.toContain('whenToUse:');

      const cliCheck = runCodexSetup(['--check', '--codex-home', tmp, '--json'], { repoRoot: REPO_ROOT });
      expect(cliCheck.exitCode).toBe(0);
      const parsed = JSON.parse(cliCheck.stdout);
      expect(parsed.installed).toBe(true);
      expect(parsed.agentsRulePresent).toBe(true);

      const uninst = uninstallCodexPlugin({ codexHome: tmp });
      expect(uninst.uninstalled).toBe(true);

      const cfgCleaned = readFileSync(cfgPath, 'utf8');
      expect(cfgCleaned).toContain('model = "gpt-test"');
      expect(cfgCleaned).toContain('[mcp_servers.other]');
      expect(cfgCleaned).not.toContain('zoom_cockpit');

      const agentsCleaned = readFileSync(agentsPath, 'utf8');
      expect(agentsCleaned).toContain('# Existing User Rule');
      expect(agentsCleaned).not.toContain('zoom-cockpit:start');
      expect(existsSync(skillPath)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('upserts and removes managed blocks cleanly without leaving extra blank lines', () => {
    const inserted = upsertManagedBlock('alpha = 1\n', '# S', '# E', '# S\nbeta = 2\n# E');
    expect(inserted).toBe('alpha = 1\n\n# S\nbeta = 2\n# E\n');
    const updated = upsertManagedBlock(inserted, '# S', '# E', '# S\nbeta = 3\n# E');
    expect(updated).toBe('alpha = 1\n\n# S\nbeta = 3\n# E\n');
    const removed = removeManagedBlock(updated, '# S', '# E');
    expect(removed.changed).toBe(true);
    expect(removed.text).toBe('alpha = 1\n');
  });

  it('keeps src/core/ and src/cockpit/ 100% host-agnostic (no Codex coupling)', () => {
    const coreFiles = [
      ...walk(join(REPO_ROOT, 'src', 'core')).files,
      ...walk(join(REPO_ROOT, 'src', 'cockpit')).files
    ];
    expect(coreFiles.length).toBeGreaterThan(10);
    for (const abs of coreFiles) {
      const content = readFileSync(abs, 'utf8');
      expect(content.toLowerCase()).not.toContain('codex');
    }
  });
});
