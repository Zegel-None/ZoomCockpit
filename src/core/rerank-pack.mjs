// 零向量库重排候选片段打包器（Top-N 候选文件按路径 + 骨架 + 密集命中行裁剪至 <= 1200 字符，<= 120 行）
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildFileSkeleton } from './cbm-skeleton.mjs';
import { tokenizeDualText } from './body-bm25.mjs';

const MAX_SNIPPET_READ_BYTES = 49152;

function readBoundedFileText(absPath) {
  try {
    const st = statSync(absPath);
    if (st.size <= MAX_SNIPPET_READ_BYTES) return readFileSync(absPath, 'utf8');
    const fd = openSync(absPath, 'r');
    try {
      const buf = Buffer.allocUnsafe(MAX_SNIPPET_READ_BYTES);
      const n = readSync(fd, buf, 0, MAX_SNIPPET_READ_BYTES, 0);
      return buf.subarray(0, n).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

function extractDenseMatchLines(rawText, queryTermSet, maxChars) {
  if (!rawText || maxChars < 80 || queryTermSet.size === 0) return '';
  const lines = rawText.split(/\r?\n/);
  const scored = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const toks = tokenizeDualText(line);
    let hits = 0;
    const matched = new Set();
    for (const t of toks) {
      if (queryTermSet.has(t) && !matched.has(t)) {
        matched.add(t);
        hits++;
      }
    }
    if (hits > 0) scored.push({ idx: i, hits });
  }
  if (scored.length === 0) {
    return lines.slice(0, 12).join('\n').slice(0, maxChars);
  }
  scored.sort((a, b) => b.hits - a.hits || a.idx - b.idx);
  const pickedIndices = new Set();
  const blocks = [];
  let used = 0;
  for (const cand of scored.slice(0, 12)) {
    if (pickedIndices.has(cand.idx)) continue;
    const start = Math.max(0, cand.idx - 1);
    const end = Math.min(lines.length - 1, cand.idx + 1);
    const chunkLines = [];
    for (let j = start; j <= end; j++) {
      if (pickedIndices.has(j)) continue;
      pickedIndices.add(j);
      chunkLines.push(`L${j + 1}: ${lines[j].slice(0, 160)}`);
    }
    if (chunkLines.length === 0) continue;
    const block = chunkLines.join('\n');
    if (used + block.length + 2 > maxChars) {
      if (blocks.length === 0) blocks.push(block.slice(0, maxChars));
      break;
    }
    blocks.push(block);
    used += block.length + 2;
    if (blocks.length >= 4) break;
  }
  return blocks.join('\n---\n');
}

export function packRerankCandidate(projectRoot, file, queryTermSet, { maxChars = 1200, handle = null } = {}) {
  const header = `File: ${file}`;
  const parts = [header];
  let remaining = Math.max(120, maxChars - header.length - 2);

  const skelBudget = Math.min(110, Math.max(40, Math.floor(remaining / 6)));
  const skel = buildFileSkeleton(projectRoot, file, { maxTokens: skelBudget, handle });
  if (skel?.text) {
    const trimmedSkel = skel.text.slice(0, Math.floor(remaining * 0.48)).trim();
    if (trimmedSkel) {
      parts.push(trimmedSkel);
      remaining -= trimmedSkel.length + 2;
    }
  }

  if (remaining >= 100 && projectRoot) {
    const raw = readBoundedFileText(join(projectRoot, file));
    const dense = extractDenseMatchLines(raw, queryTermSet, remaining - 12);
    if (dense) parts.push(`Matches:\n${dense}`);
  }
  return parts.join('\n').slice(0, maxChars);
}

export function packRerankCandidates(projectRoot, candidates, query, { maxChars = 1200, topN = 50, handle = null } = {}) {
  const slice = (candidates || []).slice(0, Math.max(1, topN));
  const queryTermSet = new Set(tokenizeDualText(query, { includeCjkGrams: false }));
  const documents = slice.map((item) => packRerankCandidate(projectRoot, item.file, queryTermSet, { maxChars, handle }));
  return { slice, documents };
}
