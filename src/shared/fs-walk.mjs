// 递归文件遍历原语（统一目录跳过列表与不可读目录容错语义，零外部依赖）
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_SKIP = ['node_modules', '.git'];

export const walk = (dir, opts = {}) => {
  const skipDirs = new Set(opts.skipDirs || DEFAULT_SKIP);
  const maxDepth = Number.isFinite(opts.maxDepth) ? opts.maxDepth : Infinity;
  const files = [];
  const unreadable = [];
  const visit = (d, depth) => {
    if (depth > maxDepth) return;
    let ents = [];
    try {
      ents = readdirSync(d, { withFileTypes: true });
    } catch {
      unreadable.push(d);
      if (opts.onUnreadable === 'throw') throw new Error('目录不可读：' + d);
      return;
    }
    for (const e of ents) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!skipDirs.has(e.name)) visit(p, depth + 1);
      } else {
        files.push(p);
      }
    }
  };
  visit(dir, 0);
  return { files, unreadable };
};

export const walkByExt = (dir, exts, opts = {}) => walk(dir, opts).files.filter((f) => exts.some((e) => f.endsWith(e)));
