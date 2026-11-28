// Score source that actually reached the agent. Each evidence requirement can have alternative ranges.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function normalizeRange(value) {
  const { file, startLine, endLine } = value ?? {};
  if (typeof file !== 'string' || !file || /^(?:[\\/]|[a-z]:)/i.test(file)
      || file.split(/[\\/]/).includes('..')
      || !Number.isSafeInteger(startLine) || startLine < 1
      || !Number.isSafeInteger(endLine) || endLine < startLine) {
    throw new Error('Expected a repository-relative file and an inclusive source range');
  }
  return { file: file.replaceAll('\\', '/').replace(/^\.\//, ''), startLine, endLine };
}

function addRange(index, { file, startLine, endLine }) {
  const prior = index.get(file) ?? [];
  const ordered = [...prior, [startLine, endLine]].sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of ordered) {
    const last = merged.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  index.set(file, merged);
}

function overlapLength(index, { file, startLine, endLine }) {
  return (index.get(file) ?? []).reduce(
    (sum, [start, end]) => sum + Math.max(0, Math.min(endLine, end) - Math.max(startLine, start) + 1), 0
  );
}

function covers(index, range) {
  return overlapLength(index, range) === range.endLine - range.startLine + 1;
}

function scoreRequirements(requirements, reads) {
  return requirements.filter((alternatives) => alternatives.some((range) => covers(reads, range))).length;
}

function evidenceRequirements(task) {
  if (task.noAnswer === true) {
    if (task.required?.length) throw new Error(`No-answer task ${task.id} cannot define required evidence`);
    return [];
  }
  if (!Array.isArray(task.required) || task.required.length === 0) throw new Error(`Task ${task.id} needs required evidence`);
  return task.required.map((alternatives) => {
    if (!Array.isArray(alternatives) || alternatives.length === 0) throw new Error(`Task ${task.id} has an empty evidence requirement`);
    return alternatives.map(normalizeRange);
  });
}

export function scoreAgentTrace(task, run) {
  if (task.id !== run.taskId) throw new Error(`Run task ${run.taskId} does not match ${task.id}`);
  if (!Array.isArray(run.events)) throw new Error(`Run for ${task.id} must contain events`);
  const requirements = evidenceRequirements(task);
  const relevant = new Map();
  for (const range of requirements.flat()) addRange(relevant, range);
  const reads = new Map();
  const candidates = new Set();
  let firstEvidenceMs = null;
  let firstEvidenceInputTokens = null;
  let sourceLines = 0;
  let relevantLines = 0;
  let repeatedLines = 0;
  let lastMs = 0;

  for (const event of run.events) {
    if (!Number.isFinite(event.ms) || event.ms < lastMs) throw new Error('Trace timestamps must be nonnegative and chronological');
    lastMs = event.ms;
    if (event.kind === 'candidate') {
      candidates.add(event.file);
      continue;
    }
    if (event.kind !== 'read') continue;
    const range = normalizeRange(event);
    sourceLines += range.endLine - range.startLine + 1;
    relevantLines += overlapLength(relevant, range);
    repeatedLines += overlapLength(reads, range);
    addRange(reads, range);
    if (firstEvidenceMs === null && requirements.length > 0 && scoreRequirements(requirements, reads) === requirements.length) {
      firstEvidenceMs = event.ms;
      firstEvidenceInputTokens = event.inputTokens ?? null;
    }
  }
  const covered = scoreRequirements(requirements, reads);
  const candidateRequirements = requirements.filter((alternatives) =>
    alternatives.some(({ file }) => candidates.has(file))).length;
  return {
    taskId: task.id,
    method: run.method,
    candidateHit: requirements.length ? candidateRequirements > 0 : null,
    candidateCoverage: requirements.length ? candidateRequirements / requirements.length : null,
    allCandidates: requirements.length ? candidateRequirements === requirements.length : null,
    evidenceCoverage: requirements.length ? covered / requirements.length : null,
    allEvidence: requirements.length ? covered === requirements.length : null,
    firstEvidenceMs,
    firstEvidenceInputTokens,
    sourceLines,
    irrelevantSourceLines: sourceLines - relevantLines,
    repeatedSourceLines: repeatedLines,
    elapsedMs: run.elapsedMs ?? null,
    inputTokens: run.inputTokens ?? null,
    testPassed: run.testPassed ?? null,
    correctStop: task.noAnswer === true ? run.status === 'no_answer' : null,
    status: run.status
  };
}

export function scoreAgentTraces(tasks, runs) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  if (byId.size !== tasks.length) throw new Error('Task IDs must be unique');
  return runs.map((run) => {
    const task = byId.get(run.taskId);
    if (!task) throw new Error(`Unknown task ${run.taskId}`);
    return scoreAgentTrace(task, run);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tasksPath, runsPath] = process.argv.slice(2);
  if (!tasksPath || !runsPath) throw new Error('Usage: node bench/trace-eval.mjs <tasks.json> <runs.json>');
  const tasks = JSON.parse(readFileSync(tasksPath, 'utf8'));
  const runs = JSON.parse(readFileSync(runsPath, 'utf8'));
  console.log(JSON.stringify(scoreAgentTraces(tasks, runs), null, 2));
}
