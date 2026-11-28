#!/usr/bin/env node
// ZoomCockpit 透明对比评测套件：在完全相同的候选文件池与统一 Token 标尺下对比 4 种检索方法
// 1) grep-raw   : 模拟 Agent 朴素多词 rg/grep（按命中词种类数 + 命中行数排序，Top-k 文件各取前 5 条命中行）
// 2) grep-bm25  : 强词法基线（支持 camelCase/snake_case 切词 + 中文二元组 + Okapi BM25 k1=1.5,b=0.75 全文打分）
// 3) cbm-fts    : 语法树符号索引基线（codebase-memory-mcp SQLite FTS5 BM25，关闭图传播消融对照）
// 4) zoom-locate: 本文方法（多字段种子打分 + 目标入度阻尼双向加权图 PPR alpha=0.65 + 三级边置信度 + 紧凑骨架打包）
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CK_SKIP_DIRS, closeAllCbmHandles, isRankSourceFile, openCbmGraphHandle, tokenizeRankQuery } from '../src/core/index.mjs';
import { cmdLocate } from '../src/cockpit/cockpit-locate.mjs';
import { walk } from '../src/shared/fs-walk.mjs';

const BENCH_DIR = dirname(fileURLToPath(import.meta.url));
const COMMIT_PREFIX_RE = /^[a-zA-Z]+(?:\([^)]+\))?!?:\s*/;

function collectCandidateFiles(root) {
  const out = [];
  for (const abs of walk(root, { skipDirs: CK_SKIP_DIRS }).files) {
    const rel = relative(root, abs).split(sep).join('/');
    if (isRankSourceFile(rel)) out.push({ abs, rel });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function tokenizeRawGrep(query) {
  const tokens = new Set();
  for (const m of String(query || '').matchAll(/[A-Za-z0-9_]{3,}|[\u4e00-\u9fff]+/g)) {
    tokens.add(/[\u4e00-\u9fff]/.test(m[0]) ? m[0] : m[0].toLowerCase());
  }
  return [...tokens];
}

// Baseline 1: grep-raw (distinct term coverage + matching line count)
export function retrieveGrepRaw(root, query, k = 10, meta = null, cachedFiles = null) {
  const tokens = tokenizeRawGrep(query);
  if (tokens.length === 0) {
    if (meta) meta.outputChars = 0;
    return [];
  }
  const files = cachedFiles || collectCandidateFiles(root);
  const scored = [];
  for (const { abs, rel, text } of files) {
    const raw = text !== undefined ? text : readFileSync(abs, 'utf8');
    const matched = new Set();
    const lines = [];
    let totalHits = 0;
    const rows = raw.split(/\r?\n/);
    for (let i = 0; i < rows.length; i++) {
      const low = rows[i].toLowerCase();
      const hitTerms = tokens.filter((t) => low.includes(t));
      if (hitTerms.length === 0) continue;
      for (const t of hitTerms) matched.add(t);
      totalHits++;
      if (lines.length < 5) lines.push(`${rel}:${i + 1}: ${rows[i].trim().slice(0, 120)}`);
    }
    if (matched.size > 0) scored.push({ rel, distinct: matched.size, totalHits, lines });
  }
  scored.sort((a, b) => (b.distinct - a.distinct) || (b.totalHits - a.totalHits) || a.rel.localeCompare(b.rel));
  const top = scored.slice(0, k);
  if (meta) meta.outputChars = top.flatMap((x) => x.lines).join('\n').length;
  return top.map((x) => x.rel);
}

function countTermOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0, pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++;
    pos += needle.length;
  }
  return count;
}

// Baseline 2: grep-bm25 (Okapi BM25 k1=1.5, b=0.75 with camelCase/snake_case + CJK subword tokenization)
export function retrieveGrepBm25(root, query, k = 10, meta = null, cachedFiles = null) {
  const qTerms = tokenizeRankQuery(query);
  if (qTerms.length === 0) {
    if (meta) meta.outputChars = 0;
    return [];
  }
  const files = cachedFiles || collectCandidateFiles(root);
  if (files.length === 0) return [];
  const docs = files.map((f) => {
    const raw = f.text !== undefined ? f.text : readFileSync(f.abs, 'utf8');
    const full = `${f.rel}\n${raw}`.toLowerCase();
    return { rel: f.rel, raw, full, len: Math.max(1, full.length) };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const k1 = 1.5, b = 0.75;
  const scores = new Float64Array(docs.length);

  for (const { term, weight } of qTerms) {
    const tfArr = docs.map((d) => countTermOccurrences(d.full, term));
    const df = tfArr.filter((c) => c > 0).length;
    if (df === 0) continue;
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
    for (let i = 0; i < docs.length; i++) {
      const tf = tfArr[i];
      if (tf <= 0) continue;
      const normTf = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docs[i].len / avgLen)));
      scores[i] += weight * idf * normTf;
    }
  }

  const ranked = [];
  for (let i = 0; i < docs.length; i++) {
    if (scores[i] <= 0) continue;
    const rows = docs[i].raw.split(/\r?\n/);
    const preview = [];
    for (let ln = 0; ln < rows.length && preview.length < 5; ln++) {
      const low = rows[ln].toLowerCase();
      if (qTerms.some((t) => low.includes(t.term))) {
        preview.push(`${docs[i].rel}:${ln + 1}: ${rows[ln].trim().slice(0, 120)}`);
      }
    }
    if (preview.length === 0) preview.push(`${docs[i].rel}:1: ${(rows[0] || '').trim().slice(0, 120)}`);
    ranked.push({ rel: docs[i].rel, score: scores[i], lines: preview });
  }
  ranked.sort((a, b) => (b.score - a.score) || a.rel.localeCompare(b.rel));
  const top = ranked.slice(0, k);
  if (meta) meta.outputChars = top.flatMap((x) => x.lines).join('\n').length;
  return top.map((x) => x.rel);
}

function queryCbmFtsRows(db, project, words, op) {
  const expr = words.map((w) => `"${w.replace(/"/g, '')}"`).join(` ${op} `);
  const sql = "SELECT n.file_path, n.label, n.name, n.start_line, n.end_line, bm25(nodes_fts) AS score FROM nodes_fts f JOIN nodes n ON n.id = f.rowid WHERE nodes_fts MATCH ? AND n.project = ? AND n.label != 'Section' AND n.file_path != '' ORDER BY bm25(nodes_fts) ASC LIMIT 300";
  try {
    return db.prepare(sql).all(expr, project).filter((r) => isRankSourceFile(r.file_path));
  } catch {
    return [];
  }
}

// Baseline 3: cbm-fts (AST Symbol SQLite FTS5 BM25 without Graph PPR)
export function retrieveCbmFts(root, query, k = 10, meta = null) {
  const handle = openCbmGraphHandle(root);
  const words = [...String(query || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').matchAll(/[A-Za-z0-9_]{3,}|[\u4e00-\u9fff]+/g)]
    .map((m) => (/[\u4e00-\u9fff]/.test(m[0]) ? m[0] : m[0].toLowerCase()));
  const uniq = [...new Set(words)];
  if (!handle || uniq.length === 0) {
    if (meta) meta.outputChars = 0;
    return [];
  }
  let rows = queryCbmFtsRows(handle.db, handle.project, uniq, 'AND');
  if (rows.length === 0 && uniq.length > 1) rows = queryCbmFtsRows(handle.db, handle.project, uniq, 'OR');
  const byFile = new Map();
  for (const r of rows) {
    const file = String(r.file_path).replace(/\\/g, '/');
    const entry = byFile.get(file) || { file, score: r.score, lines: [] };
    if (r.score < entry.score) entry.score = r.score;
    if (entry.lines.length < 5) entry.lines.push(`${file}:${r.start_line}-${r.end_line} [${r.label}] ${r.name}`);
    byFile.set(file, entry);
  }
  const top = [...byFile.values()].sort((a, b) => (a.score - b.score) || a.file.localeCompare(b.file)).slice(0, k);
  if (meta) meta.outputChars = top.flatMap((x) => x.lines).join('\n').length;
  return top.map((x) => x.file);
}

// Method 4 (Ours): zoom-locate (Multi-field Seeds + In-Degree Damped Bidirectional PPR + Skeleton Packing)
export function retrieveZoomLocate(root, query, k = 10, meta = null) {
  const res = cmdLocate(root, { query, k, budget: 4000, json: true });
  if (!res?.stdout) {
    if (meta) meta.outputChars = 0;
    return [];
  }
  try {
    const parsed = JSON.parse(res.stdout);
    if (meta) meta.outputChars = Math.max(0, Number(parsed.tokens || 0) * 3);
    return Array.isArray(parsed.results) ? parsed.results.map((r) => r.file).slice(0, k) : [];
  } catch {
    if (meta) meta.outputChars = 0;
    return [];
  }
}

export function retrieveZoomCompact(root, query, k = 10, meta = null) {
  const res = cmdLocate(root, { query, k, budget: 4000, compact: true });
  if (meta) meta.outputChars = (res.stdout ?? res.stderr ?? '').length;
  if (res.exitCode !== 0) return [];
  return JSON.parse(res.stdout).results.map((item) => item.file);
}

const BASELINE_RETRIEVERS = {
  'grep-raw': retrieveGrepRaw,
  'grep-bm25': retrieveGrepBm25,
  'cbm-fts': retrieveCbmFts,
  'zoom-locate': retrieveZoomLocate
};

export const RETRIEVERS = { ...BASELINE_RETRIEVERS, 'zoom-compact': retrieveZoomCompact };

export function scorePredictions(runs) {
  const n = runs.length;
  if (n === 0) return { count: 0, recallAt1: 0, recallAt3: 0, recallAt5: 0, recallAt10: 0, allGoldAt5: 0, goldCoverageAt5: 0, emptyOnNoAnswer: null, mrr: 0, avgTokens: 0, avgMs: 0 };
  let r1 = 0, r3 = 0, r5 = 0, r10 = 0, mrrSum = 0, tokSum = 0, msSum = 0;
  let goldCount = 0, allGoldAt5 = 0, goldCoverageAt5 = 0, noGoldCount = 0, stopped = 0;
  for (const r of runs) {
    const goldSet = new Set(r.gold);
    const groups = r.goldGroups ?? [...goldSet].map((file) => [file]);
    if (groups.length > 0) {
      const top5 = new Set(r.retrieved.slice(0, 5));
      const hitsAt5 = groups.filter((group) => group.some((file) => top5.has(file))).length;
      goldCount++;
      allGoldAt5 += Number(hitsAt5 === groups.length);
      goldCoverageAt5 += hitsAt5 / groups.length;
    }
    if (r.noAnswer === true) {
      noGoldCount++;
      stopped += Number(r.retrieved.length === 0);
    }
    const hitIdx = r.retrieved.findIndex((f) => goldSet.has(f));
    if (hitIdx >= 0) {
      if (hitIdx < 1) r1++;
      if (hitIdx < 3) r3++;
      if (hitIdx < 5) r5++;
      if (hitIdx < 10) r10++;
      mrrSum += 1 / (hitIdx + 1);
    }
    tokSum += Math.ceil((r.outputChars || 0) / 3);
    msSum += r.ms || 0;
  }
  const positiveDenominator = Math.max(1, n - noGoldCount);
  return {
    count: n,
    recallAt1: Number((r1 / positiveDenominator).toFixed(4)),
    recallAt3: Number((r3 / positiveDenominator).toFixed(4)),
    recallAt5: Number((r5 / positiveDenominator).toFixed(4)),
    recallAt10: Number((r10 / positiveDenominator).toFixed(4)),
    allGoldAt5: goldCount ? Number((allGoldAt5 / goldCount).toFixed(4)) : 0,
    goldCoverageAt5: goldCount ? Number((goldCoverageAt5 / goldCount).toFixed(4)) : 0,
    emptyOnNoAnswer: noGoldCount ? Number((stopped / noGoldCount).toFixed(4)) : null,
    mrr: Number((mrrSum / positiveDenominator).toFixed(4)),
    avgTokens: Number((tokSum / n).toFixed(1)),
    avgMs: Number((msSum / n).toFixed(2))
  };
}

export function extractGitHistoryDataset(repoRoot, { maxCommits = 400, maxQuestions = 150 } = {}) {
  const r = spawnSync('git', ['-C', repoRoot, 'log', '--no-merges', '--name-only', '--format=__COMMIT__%H%x09%s', '-n', String(maxCommits)], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (r.status !== 0 || !r.stdout) return [];
  const commits = [];
  let cur = null;
  for (const line of r.stdout.split(/\r?\n/)) {
    if (line.startsWith('__COMMIT__')) {
      const tab = line.indexOf('\t');
      cur = { sha: line.slice(10, tab > 0 ? tab : undefined).trim(), subject: tab > 0 ? line.slice(tab + 1).trim() : '', files: [] };
      commits.push(cur);
    } else if (cur && line.trim()) {
      cur.files.push(line.trim().replace(/\\/g, '/'));
    }
  }
  const seen = new Set();
  const items = [];
  for (const c of commits) {
    const prod = [...new Set(c.files.filter(isRankSourceFile))];
    if (prod.length < 1 || prod.length > 3) continue;
    const gold = prod.filter((f) => existsSync(join(repoRoot, f)));
    if (gold.length === 0) continue;
    const query = c.subject.replace(COMMIT_PREFIX_RE, '').trim();
    if (!query || seen.has(query)) continue;
    seen.add(query);
    items.push({ id: c.sha.slice(0, 8), split: 'git', query, gold });
    if (items.length >= maxQuestions) break;
  }
  return items;
}

export function verifyHiddenZeroLexicalOverlap(repoRoot, hiddenItems) {
  let strictZeroCount = 0;
  let strictSubwordZeroCount = 0;
  for (const item of hiddenItems) {
    const rawTerms = tokenizeRawGrep(item.query);
    const subTerms = tokenizeRankQuery(item.query).map((t) => t.term);
    const checkAny = (terms) => item.gold.some((g) => {
      const abs = join(repoRoot, g);
      if (!existsSync(abs)) return false;
      const content = `${g}\n${readFileSync(abs, 'utf8')}`.toLowerCase();
      return terms.some((t) => content.includes(t));
    });
    if (!checkAny(rawTerms)) strictZeroCount++;
    if (!checkAny(subTerms)) strictSubwordZeroCount++;
  }
  return { total: hiddenItems.length, strictZeroOverlap: strictZeroCount, strictSubwordZeroOverlap: strictSubwordZeroCount };
}

function loadFrozenTasks(root, datasetPath) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (head.status !== 0) throw new Error('Frozen evaluation requires a Git checkout');
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  if (status.status !== 0 || status.stdout.trim()) throw new Error('Frozen evaluation requires a clean working tree');
  const items = JSON.parse(readFileSync(resolve(datasetPath), 'utf8'))
    .filter((task) => task.commit === head.stdout.trim()).map((task) => {
      const goldGroups = (task.required ?? []).map((alternatives) => [...new Set(alternatives.map((range) => range.file))]);
      return { ...task, goldGroups, gold: [...new Set(goldGroups.flat())] };
    });
  if (items.length === 0) throw new Error(`No frozen tasks for commit ${head.stdout.trim()}`);
  return items;
}

export function runBenchmarkSuite({ suite = 'polyglot', repoRoot = null, hiddenPath = null, datasetPath = null, k = 10, methods = Object.keys(BASELINE_RETRIEVERS) } = {}) {
  for (const name of methods) {
    if (!Object.hasOwn(RETRIEVERS, name)) throw new Error(`Unknown retrieval method: ${name}`);
  }
  const targetRoot = suite === 'polyglot' && !repoRoot
    ? join(BENCH_DIR, 'fixtures', 'polyglot-shop')
    : resolve(repoRoot || process.cwd());

  const frozenItems = datasetPath ? loadFrozenTasks(targetRoot, datasetPath) : null;
  const cbm = openCbmGraphHandle(targetRoot);
  if (!cbm) {
    return { error: 'no-cbm', message: '未检测到 codebase-memory-mcp 图谱引擎，请先运行 zoom-cockpit setup' };
  }

  let items = [];
  let splits = [];
  if (frozenItems) {
    items = frozenItems;
    splits = [...new Set(items.map((item) => item.split)), 'all'];
  } else if (suite === 'polyglot' && !repoRoot) {
    items = JSON.parse(readFileSync(join(BENCH_DIR, 'datasets', 'polyglot-eval.json'), 'utf8'));
    splits = ['lexical', 'hidden', 'all'];
  } else {
    const gitItems = extractGitHistoryDataset(targetRoot);
    const autoHidden = hiddenPath ? resolve(hiddenPath) : join(targetRoot, 'tests', 'cockpit-nav-eval', 'hidden-deps.json');
    const hiddenRaw = existsSync(autoHidden) ? JSON.parse(readFileSync(autoHidden, 'utf8')) : [];
    const hiddenItems = hiddenRaw.map((x, idx) => ({ id: `H${idx + 1}`, split: 'hidden', query: x.query, gold: x.gold }));
    items = [...gitItems, ...hiddenItems];
    splits = hiddenItems.length > 0 ? ['git', 'hidden', 'all'] : ['git'];
  }

  const cachedFiles = collectCandidateFiles(targetRoot).map((f) => ({ ...f, text: readFileSync(f.abs, 'utf8') }));
  const hiddenSubset = items.filter((x) => x.split === 'hidden');
  const overlapAudit = hiddenSubset.length > 0 ? verifyHiddenZeroLexicalOverlap(targetRoot, hiddenSubset) : null;

  const results = {};
  const perTask = {};
  for (const name of methods) {
    const fn = RETRIEVERS[name];
    const runs = items.map((task) => {
      const meta = { outputChars: 0 };
      const start = performance.now();
      const retrieved = fn(targetRoot, task.query, k, meta, cachedFiles);
      return {
        id: task.id, split: task.split, retrieved, gold: task.gold, goldGroups: task.goldGroups,
        noAnswer: task.noAnswer, outputChars: meta.outputChars, ms: performance.now() - start
      };
    });
    results[name] = Object.fromEntries(splits.map((split) => [
      split, scorePredictions(split === 'all' ? runs : runs.filter((run) => run.split === split))
    ]));
    if (frozenItems) perTask[name] = runs;
  }

  return {
    suite: repoRoot ? 'repo' : suite,
    corpusFiles: cachedFiles.length,
    k,
    splits,
    counts: Object.fromEntries(splits.map((s) => [s, s === 'all' ? items.length : items.filter((x) => x.split === s).length])),
    hiddenOverlapAudit: overlapAudit,
    results,
    ...(frozenItems ? { perTask } : {})
  };
}

function formatMarkdownReport(rep) {
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const lines = [
    `# ZoomCockpit Navigation Benchmark (${rep.suite} · ${rep.corpusFiles} source files · k=${rep.k})`,
    rep.hiddenOverlapAudit ? `> Zero-Lexical-Overlap Audit on \`hidden\` split: **${rep.hiddenOverlapAudit.strictZeroOverlap}/${rep.hiddenOverlapAudit.total}** queries share 0 raw keywords with their target gold file(s).` : ''
  ].filter(Boolean);

  for (const sp of rep.splits) {
    lines.push('', `### Split: \`${sp}\` (n = ${rep.counts[sp]})`, '', '| Method | R@1 | R@3 | R@5 | R@10 | All Gold@5 | Gold Coverage@5 | MRR | Avg Tokens | Avg Latency (ms) |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const [mName, spMap] of Object.entries(rep.results)) {
      const m = spMap[sp];
      lines.push(`| \`${mName}\` | ${pct(m.recallAt1)} | ${pct(m.recallAt3)} | ${pct(m.recallAt5)} | ${pct(m.recallAt10)} | ${pct(m.allGoldAt5)} | ${pct(m.goldCoverageAt5)} | ${m.mrr.toFixed(3)} | ${m.avgTokens.toFixed(1)} | ${m.avgMs.toFixed(2)} |`);
    }
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const opts = { suite: 'polyglot', repoRoot: null, hiddenPath: null, k: 10, json: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite' && argv[i + 1]) opts.suite = argv[++i];
    else if (a === '--repo' && argv[i + 1]) opts.repoRoot = argv[++i];
    else if (a === '--hidden' && argv[i + 1]) opts.hiddenPath = argv[++i];
    else if (a === '--dataset' && argv[i + 1]) opts.datasetPath = argv[++i];
    else if (a === '--k' && argv[i + 1]) opts.k = Math.max(1, Number(argv[++i]) || 10);
    else if (a === '--methods' && argv[i + 1]) opts.methods = argv[++i].split(',').map((name) => name.trim());
    else if (a === '--json') opts.json = true;
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const report = runBenchmarkSuite(opts);
  closeAllCbmHandles();
  if (report.error) {
    process.stderr.write(`${report.message}\n`);
    process.exit(3);
  }
  const text = opts.json ? JSON.stringify(report, null, 2) : formatMarkdownReport(report);
  if (opts.out) {
    const absOut = resolve(opts.out);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, opts.out.endsWith('.json') ? `${JSON.stringify(report, null, 2)}\n` : `${text}\n`, 'utf8');
  }
  process.stdout.write(`${text}\n`);
}
