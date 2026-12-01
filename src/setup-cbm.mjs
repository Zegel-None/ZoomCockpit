// codebase-memory-mcp (MIT) 图谱引擎 + 100% 本地离线双模型（国内镜像竞速 + 离线目录导入）安装与自检器
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRunnableCbmBinary, resolveCbmBinary } from './core/cockpit-cbm.mjs';
import {
  checkLocalModelsStatus,
  provisionLocalModels,
  resolveOptimalExecutionDevice,
  verifyLocalModelsSmokeTest
} from './core/local-models.mjs';

const CBM_REPO = 'DeusData/codebase-memory-mcp';

export function resolveCbmReleaseAsset(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return { asset: 'codebase-memory-mcp-windows-amd64.zip', exe: 'codebase-memory-mcp.exe' };
  if (platform === 'win32' && arch === 'arm64') return { asset: 'codebase-memory-mcp-windows-arm64.zip', exe: 'codebase-memory-mcp.exe' };
  if (platform === 'darwin' && arch === 'arm64') return { asset: 'codebase-memory-mcp-darwin-arm64.tar.gz', exe: 'codebase-memory-mcp' };
  if (platform === 'darwin' && arch === 'x64') return { asset: 'codebase-memory-mcp-darwin-amd64.tar.gz', exe: 'codebase-memory-mcp' };
  if (platform === 'linux' && arch === 'x64') return { asset: 'codebase-memory-mcp-linux-amd64-portable.tar.gz', exe: 'codebase-memory-mcp' };
  if (platform === 'linux' && arch === 'arm64') return { asset: 'codebase-memory-mcp-linux-arm64-portable.tar.gz', exe: 'codebase-memory-mcp' };
  return null;
}

export function checkCbmStatus(projectRoot = process.cwd(), { modelsDir = null } = {}) {
  const bin = resolveCbmBinary(projectRoot);
  const localModels = checkLocalModelsStatus(modelsDir);
  const hardware = resolveOptimalExecutionDevice();
  if (!bin) {
    return {
      installed: false,
      modelsReady: Boolean(localModels.ready),
      binaryPath: null,
      localModels,
      hardware,
      hint: '运行 zoom-cockpit setup 自动安装 MIT 图谱引擎与本地多语言量化 ONNX 模型（自动国内镜像竞速）'
    };
  }
  return {
    installed: true,
    modelsReady: Boolean(localModels.ready),
    binaryPath: bin,
    localModels,
    hardware,
    hint: localModels.ready ? 'codebase-memory-mcp 与本地离线 ONNX 模型均已就绪' : 'codebase-memory-mcp 已就绪（运行 zoom-cockpit setup 下载本地离线 ONNX 模型）'
  };
}

async function ensureCbmInstalled(projectRoot, targetDir) {
  const status = checkCbmStatus(projectRoot);
  if (status.installed && !targetDir) {
    return { ok: true, binaryPath: status.binaryPath, source: 'cached' };
  }
  const spec = resolveCbmReleaseAsset();
  if (!spec) {
    return { ok: false, stderr: `当前平台暂不支持自动下载：${process.platform}-${process.arch}，请从 https://github.com/${CBM_REPO}/releases 手动下载并放入 PATH。` };
  }
  const destDir = targetDir ? resolve(targetDir) : join(homedir(), '.cache', 'zoom-cockpit', 'bin');
  mkdirSync(destDir, { recursive: true });
  const archivePath = join(destDir, spec.asset);
  const url = `https://github.com/${CBM_REPO}/releases/latest/download/${spec.asset}`;
  const resp = await fetch(url, { redirect: 'follow' });
  if (!resp.ok) {
    return { ok: false, stderr: `下载失败（HTTP ${resp.status}）：${url}` };
  }
  writeFileSync(archivePath, Buffer.from(await resp.arrayBuffer()));
  const extRun = spawnSync('tar', ['-xf', archivePath, '-C', destDir], { encoding: 'utf8', windowsHide: true });
  try { rmSync(archivePath, { force: true }); } catch { /* ignore */ }
  if (extRun.status !== 0) {
    return { ok: false, stderr: `解压失败：${extRun.stderr || '请确认系统内置 tar 可用'}` };
  }
  const binPath = join(destDir, spec.exe);
  if (!existsSync(binPath)) {
    return { ok: false, stderr: `解压后未找到二进制：${binPath}` };
  }
  if (process.platform !== 'win32') {
    try { chmodSync(binPath, 0o755); } catch { /* ignore */ }
  }
  if (!isRunnableCbmBinary(binPath)) {
    return { ok: false, stderr: `二进制自检失败（无法在当前系统加载执行）：${binPath}` };
  }
  const probe = spawnSync(binPath, ['--version'], { input: '', encoding: 'utf8', timeout: 3000, windowsHide: true });
  const version = !probe.error && probe.status === 0 ? String(probe.stdout || '').trim() : '';
  return { ok: true, binaryPath: binPath, source: url, ...(version ? { version } : {}) };
}

export async function runSetupCbm({
  projectRoot = process.cwd(),
  checkOnly = false,
  targetDir = null,
  modelsDir = null,
  offlineModelDir = null,
  mirror = null,
  skipModels = false,
  json = false
} = {}) {
  const status = checkCbmStatus(projectRoot, { modelsDir });
  if (checkOnly) {
    let smoke = null;
    if (status.localModels.ready) {
      smoke = await verifyLocalModelsSmokeTest(modelsDir);
    }
    const enriched = smoke ? { ...status, smokeTest: smoke, modelsReady: Boolean(status.localModels.ready && smoke.ok) } : status;
    const modelsMsg = enriched.modelsReady
      ? `本地 ONNX 双模型：已就绪并通过离线推理自检 (${status.localModels.modelsDir}, dim=${smoke?.embedDim || 'ok'}, rerank=${smoke?.rerankDtype || 'ok'}/${smoke?.rerankDevice || 'cpu'})`
      : (status.localModels.ready
        ? `本地 ONNX 双模型：文件存在但推理自检异常 (${smoke?.error || 'unknown'})`
        : '本地 ONNX 双模型：未安装（当前为 0 模型纯符号词法模式；运行 node bin/zoom-cockpit.mjs setup 自动经国内镜像下载，或 --model-dir 离线导入）');
    const out = json
      ? JSON.stringify(enriched, null, 2)
      : `${status.installed ? `CBM 图谱引擎：已就绪 (${status.binaryPath})` : `CBM 图谱引擎：未检测到（${status.hint}）`}\n${modelsMsg}`;
    return { exitCode: status.installed ? 0 : 1, stdout: out };
  }

  const cbmRes = await ensureCbmInstalled(projectRoot, targetDir);
  if (!cbmRes.ok) {
    return { exitCode: 2, stderr: cbmRes.stderr };
  }

  let modelRes = { ok: true, skipped: true, status: checkLocalModelsStatus(modelsDir) };
  if (!skipModels) {
    modelRes = await provisionLocalModels({
      targetModelsDir: modelsDir,
      offlineSourceDir: offlineModelDir,
      preferredMirror: mirror
    });
  }

  const payload = {
    installed: true,
    binaryPath: cbmRes.binaryPath,
    cbmSource: cbmRes.source,
    ...(cbmRes.version ? { version: cbmRes.version } : {}),
    localModels: modelRes.status,
    modelsReady: Boolean(modelRes.status?.ready),
    modelsSource: modelRes.source || null,
    hardware: resolveOptimalExecutionDevice(),
    ...(modelRes.error ? { modelsWarning: modelRes.error } : {})
  };

  if (!modelRes.ok && offlineModelDir) {
    return { exitCode: 2, stderr: modelRes.error, stdout: json ? JSON.stringify(payload, null, 2) : '' };
  }

  const textLines = [
    `CBM 图谱引擎就绪：${cbmRes.binaryPath}`,
    modelRes.status?.ready
      ? `本地离线双模型就绪：${modelRes.status.modelsDir} (${modelRes.source || 'cached'})`
      : `提示：本地 ONNX 模型暂未就绪（运行时将自动使用 AST+FTS5 符号混合引擎；稍后可重试 setup 或使用 --model-dir 离线导入）：${modelRes.error || 'skipped'}`
  ];
  return { exitCode: 0, stdout: json ? JSON.stringify(payload, null, 2) : textLines.join('\n') };
}
