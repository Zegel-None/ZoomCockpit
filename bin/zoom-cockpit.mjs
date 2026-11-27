#!/usr/bin/env node
// ZoomCockpit CLI 可执行入口
import { runCliMain } from '../src/cockpit/cli.mjs';

runCliMain().then((code) => {
  process.exit(code);
}).catch((err) => {
  process.stderr.write(`${err?.message || String(err)}\n`);
  process.exit(2);
});
