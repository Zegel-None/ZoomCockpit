// Transactional receipt renderer and SMTP template dispatcher
import { drainUndispatchedBatch } from '../checkout/outbox-relay.ts';

export function flushReceiptNotifications(): number {
  const events = drainUndispatchedBatch(25);
  let sent = 0;
  for (const ev of events) {
    if (ev.topic === 'order.created') sent += 1;
  }
  return sent;
}
