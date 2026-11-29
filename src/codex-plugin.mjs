// OpenAI Codex Desktop / CLI 原生插件清单生成、安装、自检与卸载器（零外部依赖，<= 350 行）
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCbmStatus } from './setup-cbm.mjs';
import { stripDshOnlySkillFields } from './antigravity-plugin.mjs';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const CODEX_PLUGIN_NAME = 'zoom-cockpit';
export const CODEX_MARKETPLACE_NAME = 'zoom-cockpit';
export const CODEX_PLUGIN_ID = `${CODEX_PLUGIN_NAME}@${CODEX_MARKETPLACE_NAME}`;
export const CODEX_MCP_SERVER_KEY = 'zoom_cockpit';

const AGENTS_BLOCK_START = '<!-- zoom-cockpit:start -->';
const AGENTS_BLOCK_END = '<!-- zoom-cockpit:end -->';
const TOML_BLOCK_START = '# >>> zoom-cockpit managed start >>>';
const TOML_BLOCK_END = '# <<< zoom-cockpit managed end <<<';

function toPosixPath(p) {
  return String(p || '').replace(/\\/g, '/');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readPackageVersion(repoRoot = PKG_ROOT) {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch { /* fallback */ }
  return '2.0.0';
}

export function resolveCodexHome({ codexHome } = {}) {
  if (typeof codexHome === 'string' && codexHome.trim()) return resolve(codexHome);
  if (process.env.CODEX_HOME && process.env.CODEX_HOME.trim()) return resolve(process.env.CODEX_HOME);
  return join(homedir(), '.codex');
}

export function resolveCodexCbmCacheDir({ cbmCacheDir } = {}) {
  if (typeof cbmCacheDir === 'string' && cbmCacheDir.trim()) return resolve(cbmCacheDir);
  return join(homedir(), '.cache', 'zoom-cockpit', 'cbm-db');
}

export function resolveCodexCliBinary({ codexBin, codexHome } = {}) {
  if (typeof codexBin === 'string' && codexBin.trim()) {
    return existsSync(codexBin) ? resolve(codexBin) : null;
  }
  if (process.env.CODEX_CLI_PATH && existsSync(process.env.CODEX_CLI_PATH)) {
    return resolve(process.env.CODEX_CLI_PATH);
  }
  const probe = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (probe.status === 0 && probe.stdout) {
    const first = probe.stdout.split(/\r?\n/).map((s) => s.trim()).find((p) => p && existsSync(p));
    if (first) return first;
  }
  const home = resolveCodexHome({ codexHome });
  const cfgPath = join(home, 'config.toml');
  if (existsSync(cfgPath)) {
    const raw = readFileSync(cfgPath, 'utf8');
    const m = raw.match(/CODEX_CLI_PATH\s*=\s*['"]([^'"]+)['"]/);
    if (m && existsSync(m[1])) return m[1];
  }
  if (process.platform === 'win32') {
    const winApps = join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
    try {
      const dirs = readdirSync(winApps)
        .filter((d) => d.startsWith('OpenAI.Codex_'))
        .sort()
        .reverse();
      for (const d of dirs) {
        const cand = join(winApps, d, 'app', 'resources', 'codex.exe');
        if (existsSync(cand)) return cand;
      }
    } catch { /* WindowsApps may be restricted */ }
  }
  return null;
}

export function buildCodexAgentsRoutingBlock() {
  return [
    AGENTS_BLOCK_START,
    '## ZoomCockpit Codebase Graph Navigation',
    '',
    'When exploring unfamiliar repositories, tracing cross-file hidden dependencies, inspecting large module structure, or checking downstream blast radius before editing code, prefer the `zoom_cockpit` MCP server (`brief`, `locate`, `zoom`, `impact`) over dumping full files or running blind repository-wide `grep` loops.',
    '',
    '- **Mandatory `root` parameter**: `zoom_cockpit` runs with `--require-root`. Always pass `root` set to the active workspace absolute path on every `brief`, `locate`, `zoom`, and `impact` call.',
    '- **Progressive 3-step zoom**: `brief({ root })` (Zoom-0 map) -> `locate({ root, query, budget: 4000 })` (PPR file ranking) -> `zoom({ root, targets: ["file"], skeleton: true })` (compressed signatures + line spans) -> `impact({ root, targets: ["file"] })` + `zoom({ root, targets: ["file:start-end"], source: true })`.',
    '- **Translate CLI hints**: When output prints `zoom-cockpit zoom ...` or `zoom-cockpit impact ...`, invoke the equivalent `zoom_cockpit` MCP tool with `root` instead of shelling out.',
    '- **When plain `rg`/`grep` is better**: Use exact lexical search directly for exact error string literals, log codes, UUIDs, environment variable names, or exhaustive 100% global rename audits.',
    AGENTS_BLOCK_END
  ].join('\n');
}

export function buildCodexConfigTomlBlock({ repoRoot = PKG_ROOT, cbmBin = null, cbmCacheDir = null } = {}) {
  const entry = toPosixPath(resolve(repoRoot, 'bin', 'zoom-cockpit.mjs'));
  const lines = [
    TOML_BLOCK_START,
    `[mcp_servers.${CODEX_MCP_SERVER_KEY}]`,
    "command = 'node'",
    `args = ['${entry}', 'mcp', '--require-root']`,
    'startup_timeout_sec = 30',
    'tool_timeout_sec = 120'
  ];
  const envEntries = [];
  if (cbmCacheDir) envEntries.push(`COCKPIT_CBM_CACHE_DIR = '${toPosixPath(resolve(cbmCacheDir))}'`);
  if (cbmBin) envEntries.push(`COCKPIT_CBM_BIN = '${toPosixPath(resolve(cbmBin))}'`);
  if (envEntries.length > 0) {
    lines.push('', `[mcp_servers.${CODEX_MCP_SERVER_KEY}.env]`, ...envEntries);
  }
  lines.push(TOML_BLOCK_END);
  return lines.join('\n');
}

export function upsertManagedBlock(existingText, startMarker, endMarker, newBlock) {
  const norm = String(existingText || '').replace(/\r\n/g, '\n');
  const re = new RegExp(`${escapeRegExp(startMarker)}[\\s\\S]*?${escapeRegExp(endMarker)}`, 'm');
  if (re.test(norm)) {
    return `${norm.replace(re, newBlock).trimEnd()}\n`;
  }
  const trimmed = norm.trimEnd();
  return trimmed ? `${trimmed}\n\n${newBlock}\n` : `${newBlock}\n`;
}

export function removeManagedBlock(existingText, startMarker, endMarker) {
  const norm = String(existingText || '').replace(/\r\n/g, '\n');
  const re = new RegExp(`\\n*${escapeRegExp(startMarker)}[\\s\\S]*?${escapeRegExp(endMarker)}\\n*`, 'm');
  if (!re.test(norm)) return { changed: false, text: norm };
  const cleaned = norm.replace(re, '\n\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trimEnd();
  return { changed: true, text: cleaned ? `${cleaned}\n` : '' };
}

function runCodexSubcmd(codexBin, args, codexHome) {
  return spawnSync(codexBin, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    env: { ...process.env, CODEX_HOME: codexHome }
  });
}

function installCodexSkillCopy(absRepo, destSkillDir) {
  const agentsDir = join(destSkillDir, 'agents');
  const assetsDir = join(destSkillDir, 'assets');
  mkdirSync(agentsDir, { recursive: true });
  mkdirSync(assetsDir, { recursive: true });
  const rawSkill = readFileSync(join(absRepo, 'skills', CODEX_PLUGIN_NAME, 'SKILL.md'), 'utf8');
  writeFileSync(join(destSkillDir, 'SKILL.md'), stripDshOnlySkillFields(rawSkill), 'utf8');
  const yamlSrc = join(absRepo, 'skills', CODEX_PLUGIN_NAME, 'agents', 'openai.yaml');
  if (existsSync(yamlSrc)) copyFileSync(yamlSrc, join(agentsDir, 'openai.yaml'));
  copyFileSync(join(absRepo, 'icon.svg'), join(assetsDir, 'logo.svg'));
}

export function checkCodexPluginStatus({ codexHome, repoRoot = PKG_ROOT } = {}) {
  const home = resolveCodexHome({ codexHome });
  const cfgPath = join(home, 'config.toml');
  const agentsPath = join(home, 'AGENTS.md');
  const cfgText = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : '';
  const agentsText = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
  const pluginEnabled = new RegExp(`\\[plugins\\."${escapeRegExp(CODEX_PLUGIN_ID)}"\\][\\s\\S]*?enabled\\s*=\\s*true`).test(cfgText);
  const mcpConfigured = new RegExp(`\\[mcp_servers\\.${escapeRegExp(CODEX_MCP_SERVER_KEY)}\\]`).test(cfgText);
  const cacheDir = join(home, 'plugins', 'cache', CODEX_MARKETPLACE_NAME, CODEX_PLUGIN_NAME);
  const pluginCachePresent = existsSync(cacheDir);
  const standaloneSkillPresent = existsSync(join(home, 'skills', CODEX_PLUGIN_NAME, 'SKILL.md'));
  const agentsRulePresent = agentsText.includes(AGENTS_BLOCK_START) && agentsText.includes(AGENTS_BLOCK_END);
  const mode = (pluginEnabled && pluginCachePresent) ? 'native-plugin' : (mcpConfigured ? 'config-toml' : 'not-installed');
  const cbm = checkCbmStatus(repoRoot);
  return {
    installed: mode !== 'not-installed',
    mode,
    codexHome: home,
    pluginId: CODEX_PLUGIN_ID,
    pluginEnabled,
    pluginCachePresent,
    mcpConfigured,
    standaloneSkillPresent,
    agentsRulePresent,
    cbm
  };
}

export function installCodexPlugin({
  repoRoot = PKG_ROOT,
  codexHome,
  codexBin,
  cbmBin = null,
  cbmCacheDir,
  mode = 'auto',
  withAgentsRule = true
} = {}) {
  const absRepo = resolve(repoRoot);
  const home = resolveCodexHome({ codexHome });
  const cacheDir = resolveCodexCbmCacheDir({ cbmCacheDir });
  const resolvedCbm = cbmBin ? resolve(cbmBin) : checkCbmStatus(absRepo).binaryPath;
  mkdirSync(home, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });

  const resolvedCodexBin = mode === 'config' ? null : resolveCodexCliBinary({ codexBin, codexHome: home });
  const useNative = mode === 'native' || (mode === 'auto' && Boolean(resolvedCodexBin));
  if (mode === 'native' && !resolvedCodexBin) {
    throw new Error('未检测到 codex 可执行文件，无法执行 native 插件安装（可传入 --mode config 走 config.toml 直配模式）');
  }

  let installedMode = 'config-toml';
  let pluginPath = null;
  if (useNative) {
    const mpRes = runCodexSubcmd(resolvedCodexBin, ['plugin', 'marketplace', 'add', absRepo, '--json'], home);
    if (mpRes.status !== 0) {
      throw new Error(`Codex marketplace 注册失败：${(mpRes.stderr || mpRes.stdout || '').trim()}`);
    }
    const addRes = runCodexSubcmd(resolvedCodexBin, ['plugin', 'add', CODEX_PLUGIN_ID, '--json'], home);
    if (addRes.status !== 0) {
      throw new Error(`Codex 原生插件安装失败：${(addRes.stderr || addRes.stdout || '').trim()}`);
    }
    try {
      const jsonLine = (addRes.stdout || '').trim();
      const idx = jsonLine.indexOf('{');
      if (idx >= 0) pluginPath = JSON.parse(jsonLine.slice(idx)).installedPath || null;
    } catch { /* optional */ }
    installedMode = 'native-plugin';
  } else {
    const cfgPath = join(home, 'config.toml');
    const existingCfg = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : '';
    const block = buildCodexConfigTomlBlock({ repoRoot: absRepo, cbmBin: resolvedCbm, cbmCacheDir: cacheDir });
    writeFileSync(cfgPath, upsertManagedBlock(existingCfg, TOML_BLOCK_START, TOML_BLOCK_END, block), 'utf8');
    installCodexSkillCopy(absRepo, join(home, 'skills', CODEX_PLUGIN_NAME));
  }

  const agentsPath = join(home, 'AGENTS.md');
  if (withAgentsRule) {
    const existingAgents = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
    writeFileSync(agentsPath, upsertManagedBlock(existingAgents, AGENTS_BLOCK_START, AGENTS_BLOCK_END, buildCodexAgentsRoutingBlock()), 'utf8');
  }

  return {
    installed: true,
    mode: installedMode,
    codexHome: home,
    codexBin: resolvedCodexBin || null,
    pluginId: CODEX_PLUGIN_ID,
    pluginPath,
    version: readPackageVersion(absRepo),
    agentsRuleUpdated: Boolean(withAgentsRule),
    cbmCacheDir: cacheDir,
    cbmBinaryPath: resolvedCbm || null
  };
}

export function uninstallCodexPlugin({ codexHome, codexBin } = {}) {
  const home = resolveCodexHome({ codexHome });
  const removed = [];
  const resolvedCodexBin = resolveCodexCliBinary({ codexBin, codexHome: home });
  const status = checkCodexPluginStatus({ codexHome: home });

  if (status.pluginEnabled && resolvedCodexBin) {
    const rmPlg = runCodexSubcmd(resolvedCodexBin, ['plugin', 'remove', CODEX_PLUGIN_ID], home);
    if (rmPlg.status === 0) removed.push(`plugin:${CODEX_PLUGIN_ID}`);
    const rmMp = runCodexSubcmd(resolvedCodexBin, ['plugin', 'marketplace', 'remove', CODEX_MARKETPLACE_NAME], home);
    if (rmMp.status === 0) removed.push(`marketplace:${CODEX_MARKETPLACE_NAME}`);
  }

  const cfgPath = join(home, 'config.toml');
  if (existsSync(cfgPath)) {
    const next = removeManagedBlock(readFileSync(cfgPath, 'utf8'), TOML_BLOCK_START, TOML_BLOCK_END);
    if (next.changed) {
      writeFileSync(cfgPath, next.text, 'utf8');
      removed.push('config.toml:zoom_cockpit');
    }
  }

  const skillDir = join(home, 'skills', CODEX_PLUGIN_NAME);
  if (existsSync(join(skillDir, 'SKILL.md'))) {
    rmSync(skillDir, { recursive: true, force: true });
    removed.push('skills/zoom-cockpit');
  }

  const agentsPath = join(home, 'AGENTS.md');
  if (existsSync(agentsPath)) {
    const next = removeManagedBlock(readFileSync(agentsPath, 'utf8'), AGENTS_BLOCK_START, AGENTS_BLOCK_END);
    if (next.changed) {
      if (next.text.trim()) writeFileSync(agentsPath, next.text, 'utf8');
      else rmSync(agentsPath, { force: true });
      removed.push('AGENTS.md:zoom-cockpit');
    }
  }

  return { uninstalled: removed.length > 0, codexHome: home, removed };
}

function parseCodexSetupFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') flags.help = true;
    else if (a === '--check' || a === '--uninstall' || a === '--json' || a === '--codex' || a === '--no-agents-rule') flags[a.slice(2)] = true;
    else if ((a === '--codex-home' || a === '--codex-bin' || a === '--cache-dir' || a === '--cbm-bin' || a === '--mode' || a === '--host') && argv[i + 1]) {
      flags[a.slice(2)] = argv[++i];
    }
  }
  return flags;
}

export function runCodexSetup(argv = [], opts = {}) {
  const flags = parseCodexSetupFlags(argv);
  if (flags.help) {
    return {
      exitCode: 0,
      stdout: [
        '用法：zoom-cockpit setup --codex [--check] [--uninstall] [--mode auto|native|config] [--codex-home <目录>] [--codex-bin <路径>] [--no-agents-rule] [--json]',
        '  检测到 Codex Desktop/CLI 时默认走原生插件市场安装（zoom-cockpit@zoom-cockpit），否则回落至 ~/.codex/config.toml + skills + AGENTS.md'
      ].join('\n')
    };
  }
  const repoRoot = opts.repoRoot || PKG_ROOT;
  const baseOpts = { codexHome: flags['codex-home'], codexBin: flags['codex-bin'], repoRoot };
  if (flags.check) {
    const st = checkCodexPluginStatus(baseOpts);
    const text = flags.json
      ? JSON.stringify(st, null, 2)
      : (st.installed
        ? `Codex 适配已就绪（模式：${st.mode}；CODEX_HOME：${st.codexHome}；AGENTS.md 路由：${st.agentsRulePresent ? '已写入' : '未写入'}；图谱引擎：${st.cbm.installed ? st.cbm.binaryPath : '未安装'}）`
        : `Codex 适配未就绪（CODEX_HOME：${st.codexHome}）`);
    return { exitCode: st.installed ? 0 : 1, stdout: text };
  }
  if (flags.uninstall) {
    const res = uninstallCodexPlugin(baseOpts);
    const text = flags.json
      ? JSON.stringify(res, null, 2)
      : (res.uninstalled ? `已卸载 Codex 适配：${res.removed.join(', ')}` : `卸载未执行：${res.codexHome} 中未检测到 ZoomCockpit 安装项`);
    return { exitCode: res.uninstalled ? 0 : 1, stdout: text };
  }
  const res = installCodexPlugin({
    ...baseOpts,
    cbmBin: flags['cbm-bin'] || null,
    cbmCacheDir: flags['cache-dir'],
    mode: flags.mode || 'auto',
    withAgentsRule: !flags['no-agents-rule']
  });
  const text = flags.json
    ? JSON.stringify(res, null, 2)
    : `Codex 适配安装成功（模式：${res.mode}）\n  CODEX_HOME：${res.codexHome}\n  插件标识：${res.pluginId}${res.pluginPath ? `\n  插件缓存：${res.pluginPath}` : ''}\n  AGENTS.md 路由：${res.agentsRuleUpdated ? '已写入' : '已跳过'}\n  图谱引擎：${res.cbmBinaryPath || '未检测到（请运行 zoom-cockpit setup 安装 codebase-memory-mcp）'}`;
  return { exitCode: 0, stdout: text };
}
