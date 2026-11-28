// Budget JSON as delivered to the agent. Omission counts include the requested top-k only.
import { estimateTokens } from '../core/index.mjs';

export function compactResponse(payload, budget, exitCode = 0) {
  const stdout = JSON.stringify(payload);
  if (estimateTokens(stdout) <= budget) return { exitCode, stdout };
  const error = '{"status":"budget_exceeded"}';
  if (estimateTokens(error) <= budget) return { exitCode: 3, stdout: error };
  return { exitCode: 3, stderr: 'budget_exceeded: increase the output budget' };
}

export function packCompactResults(results, budget, fields = {}, exitCode = 0) {
  let accepted = null;
  const kept = [];
  for (const result of results) {
    kept.push(result);
    const payload = { ...fields, results: kept, omitted: results.length - kept.length };
    const stdout = JSON.stringify(payload);
    if (estimateTokens(stdout) > budget) break;
    accepted = { exitCode, stdout };
  }
  return accepted ?? compactResponse({ status: 'budget_exceeded' }, budget, 3);
}
