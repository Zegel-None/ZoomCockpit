// Host-side observation of dynamic tool output and a later model input on the same turn.
export function createDeliveryTracker() {
  const key = (threadId, turnId, callId) => JSON.stringify([threadId, turnId, callId]);
  const pending = new Map();
  const input = new Map();
  return {
    submitted({ threadId, turnId, callId }, text, trace) {
      const id = key(threadId, turnId, callId);
      if (pending.has(id)) throw new Error('Duplicate tool trace call');
      trace.delivery = 'unconfirmed';
      pending.set(id, { threadId, turnId, text, trace, acceptedAfter: null });
    },
    completed({ threadId, turnId, item }, acknowledgedMs) {
      if (item.type !== 'dynamicToolCall' || item.status !== 'completed' || item.success !== true) return;
      const record = pending.get(key(threadId, turnId, item.id));
      const items = item.contentItems;
      if (!record || items?.length !== 1 || items[0].type !== 'inputText' || items[0].text !== record.text) return;
      if (record.acceptedAfter === null) {
        record.acceptedAfter = input.get(threadId) ?? 0;
        if (Number.isFinite(acknowledgedMs)) record.trace.ms = acknowledgedMs;
      }
    },
    used({ threadId, turnId, tokenUsage }) {
      const total = tokenUsage.total.inputTokens;
      if (!Number.isSafeInteger(total) || total <= (input.get(threadId) ?? 0)) return;
      input.set(threadId, total);
      for (const record of pending.values()) {
        if (record.threadId !== threadId || record.turnId !== turnId || record.acceptedAfter === null
            || record.trace.delivery === 'confirmed' || total <= record.acceptedAfter) continue;
        record.trace.delivery = 'confirmed';
        record.trace.inputTokens = total;
      }
    },
    ended({ threadId, turn }) {
      for (const [id, record] of pending) {
        if (record.threadId === threadId && record.turnId === turn.id) pending.delete(id);
      }
    }
  };
}
