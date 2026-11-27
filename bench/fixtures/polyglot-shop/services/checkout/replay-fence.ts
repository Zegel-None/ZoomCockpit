// Deterministic payload digest lock preventing duplicate mutation on client retries
import { createHash } from 'node:crypto';

const INFLIGHT_SLOTS = new Map<string, unknown>();

export function acquireSlotFingerprint(actor: string, externalKey: string, body: Record<string, unknown>) {
  const canonical = JSON.stringify(body, Object.keys(body).sort());
  const slotHash = createHash('sha256').update(`${actor}|${externalKey}|${canonical}`).digest('hex').slice(0, 24);
  if (INFLIGHT_SLOTS.has(slotHash)) {
    return { slotHash, cachedResult: INFLIGHT_SLOTS.get(slotHash) };
  }
  return { slotHash, cachedResult: null };
}

export function commitSlotOutcome(slotHash: string, outcome: unknown) {
  INFLIGHT_SLOTS.set(slotHash, outcome);
}
