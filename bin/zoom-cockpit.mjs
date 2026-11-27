#!/usr/bin/env node
// ZoomCockpit CLI 可执行入口
import { runAntigravitySetup } from '../src/antigravity-plugin.mjs';
import { runCodexSetup } from '../src/codex-plugin.mjs';
import { runCliMain } from '../src/cockpit/cli.mjs';

function detectHostSetupTarget(argv) {
  if (argv[0] !== 'setup') return null;
  if (argv.includes('--antigravity')) return 'antigravity';
  if (argv.includes('--codex')) return 'codex';
  const hostIdx = argv.indexOf('--host');
  const hostVal = hostIdx >= 0 ? argv[hostIdx + 1] : null;
  if (hostVal === 'antigravity' || hostVal === 'codex') return hostVal;
  return null;
}

const cliArgv = process.argv.slice(2);
const hostTarget = detectHostSetupTarget(cliArgv);
if (hostTarget) {
  try {
    const res = hostTarget === 'antigravity'
      ? runAntigravitySetup(cliArgv.slice(1))
      : runCodexSetup(cliArgv.slice(1));
    if (res.stdout) process.stdout.write(`${res.stdout}\n`);
    if (res.stderr) process.stderr.write(`${res.stderr}\n`);
    process.exit(res.exitCode ?? 0);
  } catch (err) {
    process.stderr.write(`${err?.message || String(err)}\n`);
    process.exit(2);
  }
}

runCliMain(cliArgv).then((code) => {
  process.exit(code);
}).catch((err) => {
  process.stderr.write(`${err?.message || String(err)}\n`);
  process.exit(2);
});
