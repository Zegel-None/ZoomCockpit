// Per-client token bucket & burst throttling state machine
const BUCKETS = new Map<string, { remaining: number; resetAt: number }>();

export function evaluateRateWindow(clientKey: string, routeGroup: string) {
  const now = Date.now();
  const composite = `${clientKey}:${routeGroup}`;
  const slot = BUCKETS.get(composite);
  if (!slot || now >= slot.resetAt) {
    BUCKETS.set(composite, { remaining: 59, resetAt: now + 60_000 });
    return { ok: true, coolDownMs: 0 };
  }
  if (slot.remaining <= 0) {
    return { ok: false, coolDownMs: Math.max(50, slot.resetAt - now) };
  }
  slot.remaining -= 1;
  return { ok: true, coolDownMs: 0 };
}
