// ZoomCockpit 独立命令行与 stdio MCP 入口调度器（<= 160 行）
import { resolve } from 'node:path';
import { createGenericCockpitAdapter } from './adapter-protocol.mjs';
import { cmdBrief, cmdZoom } from './cockpit-commands.mjs';
import { cmdLocate, cmdLocateAsync } from './cockpit-locate.mjs';
import { cmdCockpitImpact } from './cockpit-impact.mjs';
import { startCockpitMcp } from './cockpit-mcp.mjs';
import { checkCbmStatus, runSetupCbm } from '../setup-cbm.mjs';

const BOOL_FLAGS = new Set([
  'json', 'compact', 'evidence', 'relocate-identical', 'help', 'h', 'skeleton', 'source',
  'stubs', 'decisions', 'full', 'trace', 'check', 'require-root', 'include-tests',
  'include-aux', 'context-pack', 'with-symbols', 'rerank', 'no-rerank', 'no-semantic',
  'zero-model', 'skip-models', 'diff'
]);

export const STANDALONE_HELP = [
  'ZoomCockpit · 100% 本地离线代码知识图谱与影响面驾驶舱（默认零模型极速运行 · CLI + 常驻 stdio MCP + 原生插件）',
  '',
  '用法：zoom-cockpit <命令> [参数] [--root <仓库路径>]',
  '  brief [--focus auto|<文件或任务>] [--budget <tok>] [--json] [--out <file>]  生成全局根视口、压缩续接工作集或任务焦点地图',
  '  locate "<任务描述>" [--budget <tok>] [--k <n>] [--intent auto|explore|test|impact|trace] [--changed <f,...>] [--exclude-seen <f,...>] [--include-tests] [--include-aux] [--context-pack] [--json|--compact [--with-symbols] [--anchor <file> [--anchor-mode outgoing|both]]] [--rerank|--no-rerank|--no-semantic|--zero-model [--rerank-top <n>]]',
  '  zoom <目标...> [--skeleton [--compact [--symbol <name>]]] [--source [--compact [--expect-sha256 <hash>]]] [--budget <tok>]',
  '  zoom <文件> --source --compact --symbol <精确名称> [--evidence]  读取唯一符号的源码范围',
  '  zoom <文件:起-止> --source --compact [--evidence | --prior-evidence-id <id> [--relocate-identical] [--recover-symbol <name>]]',
  '  impact [<文件|符号|路由|配置文件...>] [--diff [--base-ref <ref>]] [--budget <tok>] [--json|--compact]  改前防炸 / 改后残留审计与精准跑测命令',
  '  setup [--check] [--dir <安装目录>] [--models-dir <模型缓存目录>] [--model-dir <离线模型源目录>] [--mirror <镜像URL>] [--skip-models] [--json]  检测或自动安装 CBM 图谱引擎（可选下载 ONNX 双模型）',
  '  mcp [--root <仓库路径>] [--require-root]                 启动常驻热内存 stdio MCP 服务（暴露 brief/locate/zoom/impact）'
].join('\n');

export function parseStandaloneArgs(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a === '-h') {
      flags.help = true;
    } else if (a.startsWith('--')) {
      const k = a.slice(2);
      if (BOOL_FLAGS.has(k) || argv[i + 1] === undefined || argv[i + 1].startsWith('--')) {
        flags[k] = true;
      } else {
        flags[k] = argv[++i];
      }
    } else {
      pos.push(a);
    }
  }
  return { flags, pos };
}

function buildStandaloneAdapter(adapterOpt) {
  if (adapterOpt && typeof adapterOpt === 'object') return adapterOpt;
  const cliPrefix = process.env.COCKPIT_CLI_PREFIX || 'zoom-cockpit';
  return createGenericCockpitAdapter({ cliPrefix });
}

function buildLocateOpts(flags, pos, adapter) {
  const excludeSeen = typeof flags['exclude-seen'] === 'string'
    ? flags['exclude-seen'].split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const changed = typeof flags.changed === 'string'
    ? flags.changed.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const zeroModel = Boolean(flags['zero-model']);
  const rerank = (flags['no-rerank'] || zeroModel) ? false : (flags.rerank ? true : undefined);
  const semanticRecall = (flags['no-semantic'] || zeroModel) ? false : undefined;
  return {
    adapter,
    query: pos.slice(1).join(' '),
    budget: flags.budget,
    k: flags.k,
    json: Boolean(flags.json),
    compact: Boolean(flags.compact),
    anchor: flags.anchor,
    anchorMode: typeof flags['anchor-mode'] === 'string' ? flags['anchor-mode'] : undefined,
    intent: typeof flags.intent === 'string' ? flags.intent : undefined,
    changed,
    excludeSeen,
    includeTests: Boolean(flags['include-tests']),
    includeAux: Boolean(flags['include-aux']),
    contextPack: Boolean(flags['context-pack']),
    withSymbols: Boolean(flags['with-symbols']),
    localModels: zeroModel ? false : undefined,
    semanticRecall,
    rerank,
    rerankTop: flags['rerank-top']
  };
}

export function dispatchCockpitCommand(argv, defaultRoot = process.cwd(), extraOpts = {}) {
  const { flags, pos } = parseStandaloneArgs(argv);
  if (flags.help && pos[0] !== 'mcp') return { exitCode: 0, stdout: STANDALONE_HELP };
  if (pos.length === 0) return { exitCode: 3, stderr: STANDALONE_HELP };
  const root = resolve(typeof flags.root === 'string' ? flags.root : defaultRoot);
  const adapter = buildStandaloneAdapter(extraOpts.adapter);
  const cmd = pos[0];
  if (cmd === 'brief') {
    return cmdBrief(root, {
      adapter,
      json: Boolean(flags.json),
      out: flags.out,
      budget: flags.budget,
      focus: typeof flags.focus === 'string' ? flags.focus : undefined
    });
  }
  if (cmd === 'locate') {
    return cmdLocate(root, buildLocateOpts(flags, pos, adapter));
  }
  if (cmd === 'zoom') {
    return cmdZoom(root, {
      adapter, targets: pos.slice(1), stubs: Boolean(flags.stubs), decisions: Boolean(flags.decisions),
      full: Boolean(flags.full), skeleton: Boolean(flags.skeleton), source: Boolean(flags.source),
      trace: Boolean(flags.trace), json: Boolean(flags.json), compact: Boolean(flags.compact),
      expectedSha256: flags['expect-sha256'], evidence: flags.evidence, priorEvidenceId: flags['prior-evidence-id'],
      symbol: flags.symbol, recoverSymbol: flags['recover-symbol'], relocateIdentical: flags['relocate-identical'], budget: flags.budget
    });
  }
  if (cmd === 'impact') {
    return cmdCockpitImpact(root, {
      targets: pos.slice(1),
      diff: Boolean(flags.diff),
      baseRef: typeof flags['base-ref'] === 'string' ? flags['base-ref'] : undefined,
      json: Boolean(flags.json),
      compact: Boolean(flags.compact),
      budget: flags.budget,
      adapterId: adapter.id,
      cliPrefix: adapter.cliPrefix
    });
  }
  if (cmd === 'setup' && flags.check) {
    const st = checkCbmStatus(root);
    return {
      exitCode: st.installed ? 0 : 1,
      stdout: flags.json
        ? JSON.stringify(st, null, 2)
        : (st.installed
          ? `已就绪：CBM=${st.binaryPath} | ONNX模型=${st.modelsReady ? '已安装' : '未安装（零模型模式）'}`
          : `未检测到 codebase-memory-mcp（${st.hint}）`)
    };
  }
  if (cmd === 'mcp') {
    if (flags.help) return { exitCode: 0, stdout: `用法：${adapter.cliPrefix} mcp [--root <仓库路径>] [--require-root]` };
    return { exitCode: 3, stderr: 'mcp 需以独立子进程驻留运行：zoom-cockpit mcp [--root <dir>] [--require-root]' };
  }
  return { exitCode: 3, stderr: `未知命令：${cmd}\n\n${STANDALONE_HELP}` };
}

export function dispatchCockpitCommandAsync(argv, defaultRoot = process.cwd(), extraOpts = {}) {
  const { flags, pos } = parseStandaloneArgs(argv);
  if (pos[0] === 'locate' && !flags.help) {
    const adapter = buildStandaloneAdapter(extraOpts.adapter);
    const locateOpts = buildLocateOpts(flags, pos, adapter);
    const root = resolve(typeof flags.root === 'string' ? flags.root : defaultRoot);
    return cmdLocateAsync(root, locateOpts);
  }
  if (pos[0] === 'setup' && flags.check && !flags.help) {
    const root = resolve(typeof flags.root === 'string' ? flags.root : defaultRoot);
    return runSetupCbm({
      projectRoot: root,
      checkOnly: true,
      modelsDir: typeof flags['models-dir'] === 'string' ? flags['models-dir'] : null,
      json: Boolean(flags.json)
    });
  }
  return dispatchCockpitCommand(argv, defaultRoot, extraOpts);
}

export async function runCliMain(argv = process.argv.slice(2)) {
  const { flags, pos } = parseStandaloneArgs(argv);
  const root = resolve(typeof flags.root === 'string' ? flags.root : process.cwd());
  if (pos[0] === 'setup' && !flags.help) {
    const res = await runSetupCbm({
      projectRoot: root,
      checkOnly: Boolean(flags.check),
      targetDir: typeof flags.dir === 'string' ? flags.dir : null,
      modelsDir: typeof flags['models-dir'] === 'string' ? flags['models-dir'] : null,
      offlineModelDir: typeof flags['model-dir'] === 'string' ? flags['model-dir'] : null,
      mirror: typeof flags.mirror === 'string' ? flags.mirror : null,
      skipModels: Boolean(flags['skip-models']),
      json: Boolean(flags.json)
    });
    if (res.stdout) process.stdout.write(`${res.stdout}\n`);
    if (res.stderr) process.stderr.write(`${res.stderr}\n`);
    return res.exitCode ?? 0;
  }
  if (pos[0] === 'mcp' && !flags.help) {
    const adapter = buildStandaloneAdapter();
    return startCockpitMcp({
      root,
      serverName: adapter.mcpServerName,
      toolPrefix: adapter.mcpToolPrefix,
      brandName: adapter.brandName,
      requireRoot: Boolean(flags['require-root']),
      dispatchCommand: (subArgv, r) => dispatchCockpitCommandAsync(subArgv, r, { adapter })
    });
  }
  const res = await dispatchCockpitCommandAsync(argv, process.cwd());
  if (res.stdout) process.stdout.write(`${res.stdout}\n`);
  if (res.stderr) process.stderr.write(`${res.stderr}\n`);
  return res.exitCode ?? 0;
}
