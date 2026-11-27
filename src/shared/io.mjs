// 读盘容错与跨平台相对路径归一化原语（零外部依赖）
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

export const readText = (p) => {
  try {
    return { ok: true, text: readFileSync(p, 'utf8'), error: null };
  } catch (e) {
    const code = e && e.code;
    return { ok: false, text: null, error: code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
};

export const readMaybe = (p) => readText(p).text;

export const readJson = (p) => {
  const r = readText(p);
  if (!r.ok) return null;
  try {
    return JSON.parse(r.text);
  } catch {
    return null;
  }
};

export const readJsonStrict = (p) => {
  const r = readText(p);
  if (!r.ok) return { ok: false, value: null, error: r.error };
  try {
    return { ok: true, value: JSON.parse(r.text), error: null };
  } catch {
    return { ok: false, value: null, error: 'parse' };
  }
};

export const pct = (n, d) => (!Number.isFinite(d) || d === 0 ? '-' : (Math.round((n / d) * 1000) / 10) + '%');

export const relTo = (root, p) => relative(root, p).split(sep).join('/');

export const hasText = (obj, key) => !!obj && typeof obj[key] === 'string' && obj[key].trim().length > 0;
