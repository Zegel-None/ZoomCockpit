import { expect, it } from 'vitest';
import { scoreAgentTrace } from '../bench/trace-eval.mjs';

const range = (file, startLine, endLine) => ({ file, startLine, endLine });
const task = {
  id: 'related-code',
  required: [[range('entry.ts', 2, 5)], [range('dep.ts', 8, 10), range('alternative.ts', 1, 3)]]
};

it('counts exact delivered lines, joins partial ranges and keeps candidate hits distinct', () => {
  const events = [
    { kind: 'candidate', file: 'dep.ts', ms: 1 },
    { kind: 'read', ...range('entry.ts', 1, 3), ms: 2 },
    { kind: 'read', ...range('entry.ts', 3, 5), ms: 3 },
    { kind: 'read', ...range('alternative.ts', 1, 3), ms: 4, inputTokens: 950 }
  ];
  const run = { taskId: task.id, method: 'compact', status: 'completed', testPassed: false, inputTokens: 1400 };
  expect(scoreAgentTrace(task, { ...run, events: events.slice(0, 3) })).toMatchObject({
    candidateHit: true, evidenceCoverage: 0.5, allEvidence: false, firstEvidenceMs: null
  });
  expect(scoreAgentTrace(task, { ...run, events })).toMatchObject({
    allEvidence: true, evidenceCoverage: 1, firstEvidenceMs: 4, firstEvidenceInputTokens: 950,
    sourceLines: 9, irrelevantSourceLines: 1, repeatedSourceLines: 1, inputTokens: 1400, testPassed: false
  });
});

it('scores abstention separately and preserves absent model usage', () => {
  const noAnswer = { id: 'none', noAnswer: true };
  const run = { taskId: 'none', method: 'native', events: [] };
  expect(scoreAgentTrace(noAnswer, { ...run, status: 'no_answer' })).toMatchObject({
    evidenceCoverage: null, inputTokens: null, testPassed: null, correctStop: true
  });
  expect(scoreAgentTrace(noAnswer, { ...run, status: 'timeout' }).correctStop).toBe(false);
});

it('scores verified retained source at fresh coordinates without counting sent source', () => {
  const phased = {
    id: 'moved', phases: [
      { id: 'initial', snapshot: 'original', required: [[range('entry.ts', 2, 5)]] },
      { id: 'updated', snapshot: 'moved', required: [[range('entry.ts', 12, 15)]] }
    ]
  };
  const delivered = {
    kind: 'read', ...range('entry.ts', 2, 5), ms: 9, delivery: 'confirmed', snapshot: 'original', evidenceId: 'receipt-a'
  };
  const retained = {
    kind: 'retain', ...range('entry.ts', 12, 15), ms: 7, delivery: 'confirmed', snapshot: 'moved',
    status: 'identical_source', priorEvidenceId: 'receipt-a', evidenceId: 'receipt-b', inputTokens: 90
  };
  const run = {
    taskId: phased.id, method: 'relocate', phases: [
      { id: 'initial', snapshot: 'original', rootId: 'root-a', events: [delivered] },
      { id: 'updated', snapshot: 'moved', rootId: 'root-a', events: [retained] }
    ]
  };
  const score = scoreAgentTrace(phased, run);
  expect(score.allEvidence).toBe(true);
  expect(score.phases[1]).toMatchObject({
    sourceLines: 0, retainedSourceLines: 4, firstEvidenceMs: 7, firstEvidenceInputTokens: 90
  });
  for (const override of [{ resetContext: true }, { rootId: 'root-b' }]) {
    const changed = { ...run, phases: [run.phases[0], { ...run.phases[1], ...override }] };
    expect(scoreAgentTrace(phased, changed).phases[1]).toMatchObject({ allEvidence: false, invalidRetentions: 1 });
  }
  const missing = { ...run, phases: [
    { ...run.phases[0], events: [{ ...delivered, delivery: 'unconfirmed' }] }, run.phases[1]
  ] };
  expect(scoreAgentTrace(phased, missing).phases.map(({ allEvidence }) => allEvidence)).toEqual([false, false]);
});

it('keeps wrong-version source and unconfirmed tool replies out of phase coverage', () => {
  const phased = { id: 'freshness', phases: [
    { id: 'current', snapshot: 'after-edit', required: [[range('entry.ts', 2, 5)]] }
  ] };
  const run = { taskId: phased.id, phases: [{
    id: 'current', snapshot: 'after-edit', rootId: 'test-root', events: [
      { kind: 'read', ...range('entry.ts', 2, 3), delivery: 'confirmed', snapshot: 'before-edit', ms: 2 },
      { kind: 'read', ...range('entry.ts', 4, 5), delivery: 'confirmed', snapshot: 'after-edit', ms: 3 },
      { kind: 'read', ...range('entry.ts', 2, 3), delivery: 'unconfirmed', snapshot: 'after-edit', ms: 4 }
    ]
  }] };
  expect(scoreAgentTrace(phased, run).phases[0]).toMatchObject({
    allEvidence: false, unconfirmedSourceEvents: 1, mismatchedSnapshotEvents: 1, sourceLines: 2
  });
  const reset = { ...run, phases: [{ ...run.phases[0], events: [
    { kind: 'read', ...range('entry.ts', 2, 3), delivery: 'confirmed', snapshot: 'after-edit', ms: 2 },
    { kind: 'context_reset', ms: 3 },
    { kind: 'read', ...range('entry.ts', 4, 5), delivery: 'confirmed', snapshot: 'after-edit', ms: 4 }
  ] }] };
  expect(scoreAgentTrace(phased, reset).phases[0]).toMatchObject({ allEvidence: false, sourceLines: 4 });
});
