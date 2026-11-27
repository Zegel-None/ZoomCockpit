// Checkout orchestration coordinating pricing, replay deduplication, and transactional outbox
import { acquireSlotFingerprint, commitSlotOutcome } from './replay-fence.ts';
import { computeTieredSubtotal } from './pricing-rules.ts';
import { stageOutboxEnvelope } from './outbox-relay.ts';

export async function submitCheckoutFlow(accountId: string, cartPayload: Record<string, unknown>, clientNonce: string) {
  const gate = acquireSlotFingerprint(accountId, clientNonce, cartPayload);
  if (gate.cachedResult) {
    return gate.cachedResult;
  }
  const items = Array.isArray(cartPayload.items) ? cartPayload.items : [];
  const quote = computeTieredSubtotal(items, String(cartPayload.promoCode || ''));
  const record = {
    orderId: `ord_${accountId}_${Date.now()}`,
    totalCents: quote.finalCents,
    taxCents: quote.taxCents
  };
  stageOutboxEnvelope('order.created', record);
  commitSlotOutcome(gate.slotHash, record);
  return record;
}
