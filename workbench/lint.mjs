#!/usr/bin/env node
// Syntax, offline dependency allowlist, version sync, and host-agnostic lint verifier for ZoomCockpit v3.0.0
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKBENCH_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(WORKBENCH_DIR, '..');
const CHECK_DIRS = ['src', 'bin', 'bench', 'workbench'];

function collectJsFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      collectJsFiles(full, out);
    } else if (ent.isFile() && ['.mjs', '.js', '.cjs'].includes(extname(ent.name))) {
      out.push(full);
    }
  }
  return out;
}

const errors = [];

// 1. Node syntax verification across all runtime & workbench modules
const jsFiles = [join(ROOT, 'index.js'), ...CHECK_DIRS.flatMap((d) => collectJsFiles(join(ROOT, d)))].filter((f) => existsSync(f) && statSync(f).isFile());
for (const file of jsFiles) {
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    errors.push(`Syntax error in ${relative(ROOT, file)}:\n${check.stderr || check.stdout}`);
  }
}

// 2. Offline inference runtime dependencies allowlist contract
const ALLOWED_RUNTIME_DEPS = new Set(['@huggingface/transformers', 'onnxruntime-node']);
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
for (const depName of Object.keys(pkg.dependencies || {})) {
  if (!ALLOWED_RUNTIME_DEPS.has(depName)) {
    errors.push(`Contract violation: unexpected runtime dependency "${depName}" in package.json.`);
  }
}

// 3. Version synchronization contract
const verFile = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();
const agPlugin = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
const cxPlugin = JSON.parse(readFileSync(join(ROOT, '.codex-plugin', 'plugin.json'), 'utf8'));
if (pkg.version !== verFile || pkg.version !== agPlugin.version || pkg.version !== cxPlugin.version) {
  errors.push(`Version mismatch: package.json=${pkg.version}, VERSION=${verFile}, plugin.json=${agPlugin.version}, .codex-plugin/plugin.json=${cxPlugin.version}`);
}

// 4. Host-agnostic L1/L2 core contract
const FORBIDDEN_HOST_RE = /antigravity|codex/i;
for (const sub of ['src/core', 'src/cockpit']) {
  for (const file of collectJsFiles(join(ROOT, sub))) {
    const content = readFileSync(file, 'utf8');
    if (FORBIDDEN_HOST_RE.test(content)) {
      errors.push(`Host-coupling violation in ${relative(ROOT, file)}: forbidden host keyword matched.`);
    }
  }
}

// 5. rules/AGENTS.md no-frontmatter contract
const agentsMd = readFileSync(join(ROOT, 'rules', 'AGENTS.md'), 'utf8');
if (agentsMd.startsWith('---')) {
  errors.push('Contract violation: rules/AGENTS.md must not start with YAML frontmatter (---).');
}
if (!agentsMd.includes('--require-root') || !agentsMd.includes('zoom-cockpit_cockpit')) {
  errors.push('Contract violation: rules/AGENTS.md must retain --require-root and zoom-cockpit_cockpit instructions.');
}

if (errors.length > 0) {
  process.stderr.write(`[lint] Failed with ${errors.length} error(s):\n- ${errors.join('\n- ')}\n`);
  process.exit(1);
}

process.stdout.write(`[lint] Verified ${jsFiles.length} modules, offline runtime deps allowlist, version ${pkg.version}, and host-agnostic boundaries.\n`);
