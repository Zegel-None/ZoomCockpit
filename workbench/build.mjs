#!/usr/bin/env node
// Compiles Tailwind CSS v4 styles for the :3000 ZoomCockpit Diagnostic Workbench
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKBENCH_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(WORKBENCH_DIR, '..');
const INPUT_CSS = join(WORKBENCH_DIR, 'ui', 'input.css');
const OUTPUT_CSS = join(WORKBENCH_DIR, 'ui', 'styles.css');

const localBin = process.platform === 'win32'
  ? join(ROOT, 'node_modules', '.bin', 'tailwindcss.cmd')
  : join(ROOT, 'node_modules', '.bin', 'tailwindcss');

const cmd = existsSync(localBin) ? localBin : 'npx';
const args = existsSync(localBin)
  ? ['-i', INPUT_CSS, '-o', OUTPUT_CSS, '--minify']
  : ['--yes', '@tailwindcss/cli', '-i', INPUT_CSS, '-o', OUTPUT_CSS, '--minify'];

const res = spawnSync(cmd, args, {
  cwd: ROOT,
  encoding: 'utf8',
  stdio: 'inherit',
  shell: process.platform === 'win32'
});

if (res.status !== 0) {
  process.stderr.write('[workbench:build] Tailwind CSS compilation failed.\n');
  process.exit(res.status || 1);
}

for (const reqFile of ['index.html', 'app.mjs', 'state.mjs', 'render-locate.mjs', 'render-inspector.mjs', 'render-views.mjs', 'styles.css']) {
  const target = join(WORKBENCH_DIR, 'ui', reqFile);
  if (!existsSync(target)) {
    process.stderr.write(`[workbench:build] Missing required UI asset: ${target}\n`);
    process.exit(1);
  }
}

process.stdout.write('[workbench:build] Built workbench/ui/styles.css cleanly.\n');
