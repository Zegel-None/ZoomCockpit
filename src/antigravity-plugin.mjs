// Antigravity 原生插件清单生成、安装、自检与卸载器（零外部依赖，<= 260 行）
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCbmStatus } from './setup-cbm.mjs';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const ANTIGRAVITY_PLUGIN_NAME = 'zoom-cockpit';
export const ANTIGRAVITY_MCP_SERVER_KEY = 'cockpit';

function toPosixPath(p) {
  return String(p || '').replace(/\\/g, '/');
}

function readPackageVersion(repoRoot = PKG_ROOT) {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch { /* fallback */ }
  return '1.1.0';
}

export function resolveAntigravityPluginDir({ pluginDir, configRoot } = {}) {
  if (typeof pluginDir === 'string' && pluginDir.trim()) return resolve(pluginDir);
  const base = (typeof configRoot === 'string' && configRoot.trim())
    ? resolve(configRoot)
    : join(homedir(), '.gemini', 'config');
  return join(base, 'plugins', ANTIGRAVITY_PLUGIN_NAME);
}

export function resolveAntigravityCbmCacheDir({ cbmCacheDir } = {}) {
  if (typeof cbmCacheDir === 'string' && cbmCacheDir.trim()) return resolve(cbmCacheDir);
  return join(homedir(), '.cache', 'zoom-cockpit', 'cbm-db');
}

export function buildAntigravityPluginManifest({ repoRoot = PKG_ROOT, version, logo = 'assets/logo.svg' } = {}) {
  return {
    name: ANTIGRAVITY_PLUGIN_NAME,
    displayName: 'ZoomCockpit',
    version: version || readPackageVersion(repoRoot),
    description: 'Zero-dependency codebase knowledge graph navigation engine with progressive 3-step zoom (locate, skeleton zoom, multi-hop impact radar, bounded source slice).',
    logo,
    author: {
      name: 'Zegel-None',
      url: 'https://github.com/Zegel-None'
    },
    homepage: 'https://github.com/Zegel-None/ZoomCockpit',
    repository: {
      type: 'git',
      url: 'https://github.com/Zegel-None/ZoomCockpit'
    },
    suggestedPrompts: [
      'Generate a Zoom-0 repository map and load-bearing hubs for this workspace',
      'Locate modules responsible for a feature and inspect their compressed skeletons',
      'Analyze cross-file impact and regression test commands before editing a module'
    ]
  };
}

export function buildAntigravityMcpConfig({
  repoRoot = PKG_ROOT,
  cbmBin = null,
  cbmCacheDir = null,
  usePluginRoot = false
} = {}) {
  const entry = usePluginRoot
    ? '${PLUGIN_ROOT}/bin/zoom-cockpit.mjs'
    : toPosixPath(resolve(repoRoot, 'bin', 'zoom-cockpit.mjs'));
  const serverCfg = {
    command: 'node',
    args: [entry, 'mcp', '--require-root']
  };
  const env = {};
  if (cbmCacheDir) env.COCKPIT_CBM_CACHE_DIR = toPosixPath(resolve(cbmCacheDir));
  if (cbmBin) env.COCKPIT_CBM_BIN = toPosixPath(resolve(cbmBin));
  if (Object.keys(env).length > 0) serverCfg.env = env;
  return {
    mcpServers: {
      [ANTIGRAVITY_MCP_SERVER_KEY]: serverCfg
    }
  };
}

export function stripDshOnlySkillFields(rawSkillMd) {
  const normalized = String(rawSkillMd || '').replace(/\r\n/g, '\n');
  const m = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) return normalized;
  const cleanedFm = m[1]
    .replace(/^whenToUse:\s*[>|]-?\n(?:[ \t]+.+(?:\n|$))*/m, '')
    .replace(/^whenToUse:.*\n?/m, '')
    .trimEnd();
  return `---\n${cleanedFm}\n---\n${m[2]}`;
}

export function checkAntigravityPluginStatus({ pluginDir, configRoot, repoRoot = PKG_ROOT } = {}) {
  const dir = resolveAntigravityPluginDir({ pluginDir, configRoot });
  const requiredFiles = [
    'plugin.json',
    'mcp_config.json',
    join('rules', 'AGENTS.md'),
    join('skills', 'zoom-cockpit', 'SKILL.md'),
    join('assets', 'logo.svg')
  ];
  const missing = requiredFiles.filter((rel) => !existsSync(join(dir, rel)));
  let manifestValid = false;
  let mcpEntry = null;
  let mcpEntryExists = false;
  if (existsSync(join(dir, 'plugin.json'))) {
    try {
      const pj = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'));
      manifestValid = pj?.name === ANTIGRAVITY_PLUGIN_NAME;
    } catch { /* invalid json */ }
  }
  if (existsSync(join(dir, 'mcp_config.json'))) {
    try {
      const mc = JSON.parse(readFileSync(join(dir, 'mcp_config.json'), 'utf8'));
      const srv = mc?.mcpServers?.[ANTIGRAVITY_MCP_SERVER_KEY];
      mcpEntry = Array.isArray(srv?.args) ? srv.args[0] : null;
      mcpEntryExists = Boolean(mcpEntry && (mcpEntry.includes('${PLUGIN_ROOT}') || existsSync(mcpEntry)));
    } catch { /* invalid json */ }
  }
  const cbm = checkCbmStatus(repoRoot);
  const installed = missing.length === 0 && manifestValid && mcpEntryExists;
  return {
    installed,
    pluginDir: dir,
    manifestValid,
    mcpEntry,
    mcpEntryExists,
    missing,
    cbm
  };
}

export function installAntigravityPlugin({
  repoRoot = PKG_ROOT,
  pluginDir,
  configRoot,
  cbmBin = null,
  cbmCacheDir
} = {}) {
  const absRepo = resolve(repoRoot);
  const dir = resolveAntigravityPluginDir({ pluginDir, configRoot });
  const cacheDir = resolveAntigravityCbmCacheDir({ cbmCacheDir });
  const resolvedCbm = cbmBin ? resolve(cbmBin) : checkCbmStatus(absRepo).binaryPath;

  const assetsDir = join(dir, 'assets');
  const rulesDir = join(dir, 'rules');
  const skillDir = join(dir, 'skills', ANTIGRAVITY_PLUGIN_NAME);
  mkdirSync(assetsDir, { recursive: true });
  mkdirSync(rulesDir, { recursive: true });
  mkdirSync(skillDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });

  const manifest = buildAntigravityPluginManifest({ repoRoot: absRepo, logo: 'assets/logo.svg' });
  const mcpConfig = buildAntigravityMcpConfig({
    repoRoot: absRepo,
    cbmBin: resolvedCbm,
    cbmCacheDir: cacheDir,
    usePluginRoot: false
  });
  const rawSkill = readFileSync(join(absRepo, 'skills', ANTIGRAVITY_PLUGIN_NAME, 'SKILL.md'), 'utf8');
  const cleanSkill = stripDshOnlySkillFields(rawSkill);

  writeFileSync(join(dir, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeFileSync(join(dir, 'mcp_config.json'), `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');
  writeFileSync(join(skillDir, 'SKILL.md'), cleanSkill, 'utf8');
  copyFileSync(join(absRepo, 'rules', 'AGENTS.md'), join(rulesDir, 'AGENTS.md'));
  copyFileSync(join(absRepo, 'icon.svg'), join(assetsDir, 'logo.svg'));

  return {
    installed: true,
    pluginDir: dir,
    cbmCacheDir: cacheDir,
    cbmBinaryPath: resolvedCbm || null,
    mcpEntry: mcpConfig.mcpServers[ANTIGRAVITY_MCP_SERVER_KEY].args[0],
    files: [
      'plugin.json',
      'mcp_config.json',
      'assets/logo.svg',
      'rules/AGENTS.md',
      'skills/zoom-cockpit/SKILL.md'
    ]
  };
}

export function uninstallAntigravityPlugin({ pluginDir, configRoot } = {}) {
  const dir = resolveAntigravityPluginDir({ pluginDir, configRoot });
  if (!existsSync(dir)) return { uninstalled: false, pluginDir: dir, reason: '插件目录不存在' };
  const manifestPath = join(dir, 'plugin.json');
  if (!existsSync(manifestPath)) {
    return { uninstalled: false, pluginDir: dir, reason: '安全拦截：目标目录缺少 plugin.json，拒绝删除' };
  }
  try {
    const pj = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (pj?.name !== ANTIGRAVITY_PLUGIN_NAME) {
      return { uninstalled: false, pluginDir: dir, reason: `安全拦截：目标目录插件名为 ${pj?.name || 'unknown'}，非 ${ANTIGRAVITY_PLUGIN_NAME}` };
    }
  } catch {
    return { uninstalled: false, pluginDir: dir, reason: '安全拦截：plugin.json 解析失败，拒绝删除' };
  }
  rmSync(dir, { recursive: true, force: true });
  return { uninstalled: true, pluginDir: dir };
}

function parseSetupFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') flags.help = true;
    else if (a === '--check' || a === '--uninstall' || a === '--json' || a === '--antigravity') flags[a.slice(2)] = true;
    else if ((a === '--dir' || a === '--cache-dir' || a === '--cbm-bin' || a === '--config-root' || a === '--host') && argv[i + 1]) {
      flags[a.slice(2)] = argv[++i];
    }
  }
  return flags;
}

export function runAntigravitySetup(argv = [], opts = {}) {
  const flags = parseSetupFlags(argv);
  if (flags.help) {
    return {
      exitCode: 0,
      stdout: [
        '用法：zoom-cockpit setup --antigravity [--check] [--uninstall] [--dir <插件目录>] [--cache-dir <图谱缓存目录>] [--cbm-bin <二进制路径>] [--json]',
        '  默认安装至 ~/.gemini/config/plugins/zoom-cockpit（含 plugin.json / mcp_config.json / rules/AGENTS.md / skills/zoom-cockpit/SKILL.md / assets/logo.svg）'
      ].join('\n')
    };
  }
  const repoRoot = opts.repoRoot || PKG_ROOT;
  const targetOpts = { pluginDir: flags.dir, configRoot: flags['config-root'], repoRoot };
  if (flags.check) {
    const st = checkAntigravityPluginStatus(targetOpts);
    const text = flags.json
      ? JSON.stringify(st, null, 2)
      : (st.installed
        ? `Antigravity 插件已就绪：${st.pluginDir}（MCP 入口：${st.mcpEntry}；图谱引擎：${st.cbm.installed ? st.cbm.binaryPath : '未安装'}）`
        : `Antigravity 插件未就绪：${st.pluginDir}（缺失：${st.missing.join(', ') || 'manifest/entry 无效'}）`);
    return { exitCode: st.installed ? 0 : 1, stdout: text };
  }
  if (flags.uninstall) {
    const res = uninstallAntigravityPlugin(targetOpts);
    const text = flags.json
      ? JSON.stringify(res, null, 2)
      : (res.uninstalled ? `已卸载 Antigravity 插件：${res.pluginDir}` : `卸载未执行：${res.reason}`);
    return { exitCode: res.uninstalled ? 0 : 1, stdout: text };
  }
  const res = installAntigravityPlugin({
    ...targetOpts,
    cbmBin: flags['cbm-bin'] || null,
    cbmCacheDir: flags['cache-dir']
  });
  const text = flags.json
    ? JSON.stringify(res, null, 2)
    : `Antigravity 插件安装成功：${res.pluginDir}\n  MCP 入口：${res.mcpEntry} (mcp --require-root)\n  图谱缓存：${res.cbmCacheDir}\n  图谱引擎：${res.cbmBinaryPath || '未检测到（请运行 zoom-cockpit setup 安装 codebase-memory-mcp）'}`;
  return { exitCode: 0, stdout: text };
}
