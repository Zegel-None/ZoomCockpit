import { expect, it } from 'vitest';
import { createDeliveryTracker } from '../bench/trace-delivery.mjs';

it('confirms a reply only after matching host output and later input usage in the same turn', () => {
  const tracker = createDeliveryTracker();
  const threadId = 'shared-thread';
  const turnId = 'turn-one';
  const base = { threadId, turnId };
  const first = { ms: 10 };
  const second = { ms: 11 };
  tracker.submitted({ ...base, callId: 'read-a' }, 'exact source', first);
  tracker.submitted({ ...base, callId: 'read-b' }, 'another range', second);
  const usage = (total, id = turnId) => tracker.used({
    threadId, turnId: id, tokenUsage: { total: { inputTokens: total } }
  });
  usage(600);
  const completed = (id, text) => tracker.completed({
    ...base,
    item: {
      type: 'dynamicToolCall', id, status: 'completed', success: true,
      contentItems: [{ type: 'inputText', text }]
    }
  });
  completed('read-a', 'exact source');
  completed('read-b', 'truncated');
  usage(600);
  usage(650, 'other-turn');
  expect([first.delivery, second.delivery]).toEqual(['unconfirmed', 'unconfirmed']);
  usage(700);
  expect(first).toMatchObject({ delivery: 'confirmed', inputTokens: 700 });
  expect(second).toMatchObject({ delivery: 'unconfirmed' });
  tracker.ended({ threadId, turn: { id: turnId } });
  completed('read-b', 'another range');
  usage(800);
  expect(second.delivery).toBe('unconfirmed');
});
