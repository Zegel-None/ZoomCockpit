// codebase-memory-mcp (MIT) 图谱引擎自检与一键下载安装器（零外部依赖，<= 150 行）
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRunnableCbmBinary, resolveCbmBinary } from './core/cockpit-cbm.mjs';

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

export function checkCbmStatus(projectRoot = process.cwd()) {
  const bin = resolveCbmBinary(projectRoot);
  if (!bin) {
    return { installed: false, binaryPath: null, hint: '运行 zoom-cockpit setup 自动下载 MIT 协议 codebase-memory-mcp 图谱引擎' };
  }
  return { installed: true, binaryPath: bin, hint: 'codebase-memory-mcp 已就绪' };
}

export async function runSetupCbm({ projectRoot = process.cwd(), checkOnly = false, targetDir = null, json = false } = {}) {
  const status = checkCbmStatus(projectRoot);
  if (checkOnly) {
    const out = json ? JSON.stringify(status, null, 2) : (status.installed ? `已就绪：${status.binaryPath}` : `未检测到 codebase-memory-mcp（${status.hint}）`);
    return { exitCode: status.installed ? 0 : 1, stdout: out };
  }
  if (status.installed && !targetDir) {
    const out = json ? JSON.stringify(status, null, 2) : `codebase-memory-mcp 已就绪：${status.binaryPath}`;
    return { exitCode: 0, stdout: out };
  }
  const spec = resolveCbmReleaseAsset();
  if (!spec) {
    return { exitCode: 2, stderr: `当前平台暂不支持自动下载：${process.platform}-${process.arch}，请从 https://github.com/${CBM_REPO}/releases 手动下载并放入 PATH。` };
  }
  const destDir = targetDir ? resolve(targetDir) : join(homedir(), '.cache', 'zoom-cockpit', 'bin');
  mkdirSync(destDir, { recursive: true });
  const archivePath = join(destDir, spec.asset);
  const url = `https://github.com/${CBM_REPO}/releases/latest/download/${spec.asset}`;
  const resp = await fetch(url, { redirect: 'follow' });
  if (!resp.ok) {
    return { exitCode: 2, stderr: `下载失败（HTTP ${resp.status}）：${url}` };
  }
  writeFileSync(archivePath, Buffer.from(await resp.arrayBuffer()));
  const extRun = spawnSync('tar', ['-xf', archivePath, '-C', destDir], { encoding: 'utf8', windowsHide: true });
  try { rmSync(archivePath, { force: true }); } catch { /* ignore */ }
  if (extRun.status !== 0) {
    return { exitCode: 2, stderr: `解压失败：${extRun.stderr || '请确认系统内置 tar 可用'}` };
  }
  const binPath = join(destDir, spec.exe);
  if (!existsSync(binPath)) {
    return { exitCode: 2, stderr: `解压后未找到二进制：${binPath}` };
  }
  if (process.platform !== 'win32') {
    try { chmodSync(binPath, 0o755); } catch { /* ignore */ }
  }
  if (!isRunnableCbmBinary(binPath)) {
    return { exitCode: 2, stderr: `二进制自检失败（无法在当前系统加载执行）：${binPath}` };
  }
  const probe = spawnSync(binPath, ['--version'], { input: '', encoding: 'utf8', timeout: 3000, windowsHide: true });
  const version = !probe.error && probe.status === 0 ? String(probe.stdout || '').trim() : '';
  const payload = { installed: true, binaryPath: binPath, source: url, ...(version ? { version } : {}) };
  return { exitCode: 0, stdout: json ? JSON.stringify(payload, null, 2) : `安装成功：${binPath}` };
}
