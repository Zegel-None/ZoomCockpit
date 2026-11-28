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
