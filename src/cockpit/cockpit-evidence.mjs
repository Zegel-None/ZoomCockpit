import { createHash } from 'node:crypto';
import { sha256 } from '../shared/hash.mjs';

export const SOURCE_EVIDENCE_ID = /^(?:[a-f0-9]{64}|z2\.[A-Za-z0-9_-]{64})$/;
const PART_BYTES = 16;
const MAX_SCAN_BYTES = 8 * 1024 * 1024;
const MAX_SCAN_WINDOWS = 10000;

function fingerprint(value) {
  return createHash('sha256').update(value).digest().subarray(0, PART_BYTES);
}

function scope(range) {
  return fingerprint(JSON.stringify([range.root, range.rel, range.startLine, range.endLine]));
}

function fileRevision(digest) {
  return Buffer.from(digest.slice(0, PART_BYTES * 2), 'hex');
}

export function createSourceEvidenceId(range, digest, source) {
  return 'z2.' + Buffer.concat([scope(range), fileRevision(digest), fingerprint(source)]).toString('base64url');
}

export function inspectSourceEvidence(id, range, digest, source) {
  if (!id.startsWith('z2.')) {
    const legacy = sha256(JSON.stringify(['zoom-source-v1', range.root, range.rel, range.startLine, range.endLine, digest]));
    return { matches: id === legacy, slice: null };
  }
  const parts = Buffer.from(id.slice(3), 'base64url');
  if (!parts.subarray(0, PART_BYTES).equals(scope(range))) return { matches: false, slice: null };
  const slice = parts.subarray(2 * PART_BYTES);
  const matches = typeof source === 'string'
    && parts.subarray(PART_BYTES, 2 * PART_BYTES).equals(fileRevision(digest))
    && slice.equals(fingerprint(source));
  return { matches, slice };
}

export function findIdenticalSource(lines, fileBytes, width, digest) {
  const windows = lines.length - width + 1;
  if (windows <= 0 || windows > MAX_SCAN_WINDOWS || fileBytes * width > MAX_SCAN_BYTES) return null;
  let found = null;
  for (let offset = 0; offset < windows; offset++) {
    const source = lines.slice(offset, offset + width).join('\n');
    if (!fingerprint(source).equals(digest)) continue;
    if (found) return null;
    found = { startLine: offset + 1, endLine: offset + width, source };
  }
  return found;
}
