// SHA-256 与深层键排序归一化原语（零外部依赖）
import { createHash } from 'node:crypto';

export const sha256 = (value) => createHash('sha256').update(value ?? '').digest('hex');

export const sha256Short = (value, len = 12) => sha256(value).slice(0, len);

export const sortKeysDeep = (v) => {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeysDeep(v[k])]));
  return v;
};
