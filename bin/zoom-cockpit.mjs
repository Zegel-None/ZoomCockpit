#!/usr/bin/env node
// ZoomCockpit CLI 可执行入口
import { runAntigravitySetup } from '../src/antigravity-plugin.mjs';
import { runCliMain } from '../src/cockpit/cli.mjs';

function isAntigravitySetupInvocation(argv) {
  if (argv[0] !== 'setup') return false;
  if (argv.includes('--antigravity')) return true;
  const hostIdx = argv.indexOf('--host');
  return hostIdx >= 0 && argv[hostIdx + 1] === 'antigravity';
}

const cliArgv = process.argv.slice(2);
if (isAntigravitySetupInvocation(cliArgv)) {
  try {
    const res = runAntigravitySetup(cliArgv.slice(1));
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
