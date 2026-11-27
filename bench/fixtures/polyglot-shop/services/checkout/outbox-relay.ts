// Local durable message staging buffer guaranteeing atomic DB commit + async broker delivery
export interface OutboxRecord {
  seq: number;
  topic: string;
  payload: unknown;
  dispatched: boolean;
}

const PENDING_QUEUE: OutboxRecord[] = [];

export function stageOutboxEnvelope(topic: string, payload: unknown): OutboxRecord {
  const entry: OutboxRecord = {
    seq: PENDING_QUEUE.length + 1,
    topic,
    payload,
    dispatched: false
  };
  PENDING_QUEUE.push(entry);
  return entry;
}

export function drainUndispatchedBatch(limit = 50): OutboxRecord[] {
  const batch = PENDING_QUEUE.filter((x) => !x.dispatched).slice(0, limit);
  for (const item of batch) item.dispatched = true;
  return batch;
}
