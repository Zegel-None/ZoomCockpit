import { mkdtempSync, renameSync, rmdirSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { computeQuickRepoFingerprint } from '../src/core/cockpit-cache.mjs';

it('invalidates a cache when a file is renamed or a non-newest file is edited', () => {
  const root = mkdtempSync(join(tmpdir(), 'zoom-cockpit-fingerprint-'));
  const first = join(root, 'before.ts');
  const renamed = join(root, 'after.ts');
  const newest = join(root, 'most-recent.ts');
  try {
    writeFileSync(first, 'export const value = 1;\n');
    writeFileSync(newest, 'export const newest = 3;\n');
    utimesSync(first, 100, 100);
    const original = computeQuickRepoFingerprint(root);
    expect(computeQuickRepoFingerprint(root)).toBe(original);
    renameSync(first, renamed);
    const afterRename = computeQuickRepoFingerprint(root);
    expect(afterRename).not.toBe(original);
    writeFileSync(renamed, 'export const value = 2;\n');
    utimesSync(renamed, 200, 200);
    expect(computeQuickRepoFingerprint(root)).not.toBe(afterRename);
  } finally {
    for (const file of [first, renamed, newest]) {
      try { unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(root);
  }
});
