import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Database, Queryable } from "../db/database";

export interface OutboxEvent {
  sequence: number;
  id: string;
  topic: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  correlationId: string;
  occurredAt: string;
}

interface Row {
  sequence: string;
  id: string;
  topic: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: unknown;
  correlation_id: string;
  occurred_at: Date;
}

const toEvent = (r: Row): OutboxEvent => ({
  sequence: Number(r.sequence),
  id: r.id,
  topic: r.topic,
  aggregateType: r.aggregate_type,
  aggregateId: r.aggregate_id,
  payload: r.payload,
  correlationId: r.correlation_id,
  occurredAt: r.occurred_at.toISOString(),
});

/**
 * Records a domain event in the caller's transaction (docs/03 "transactional outbox"): if the change
 * rolls back, so does its event, and no event is published for a change that never happened.
 */
export async function appendEvent(
  client: Queryable,
  e: { topic: string; aggregateType: string; aggregateId: string; payload: unknown; correlationId: string }
): Promise<{ id: string; sequence: number }> {
  const id = randomUUID();
  const { rows } = await client.query<{ sequence: string }>(
    `INSERT INTO outbox (id, topic, aggregate_type, aggregate_id, payload, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING sequence`,
    [id, e.topic, e.aggregateType, e.aggregateId, JSON.stringify(e.payload), e.correlationId]
  );
  return { id, sequence: Number(rows[0]!.sequence) };
}

/**
 * Publishes up to `limit` unpublished events, oldest first, and marks them published only if the
 * handler succeeds. Rows are locked with SKIP LOCKED, so two drainers never publish the same event.
 * Delivery is at least once: consumers dedupe by event id (docs/03).
 */
export async function drainOutbox(
  db: Database,
  handler: (events: OutboxEvent[]) => Promise<void>,
  limit = 100
): Promise<number> {
  return db.tx(async (client: PoolClient) => {
    const { rows } = await client.query<Row>(
      `SELECT * FROM outbox WHERE published_at IS NULL ORDER BY sequence LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit]
    );
    if (!rows.length) return 0;
    await handler(rows.map(toEvent));
    await client.query("UPDATE outbox SET published_at = now() WHERE sequence = ANY($1::bigint[])", [
      rows.map((r) => r.sequence),
    ]);
    return rows.length;
  });
}

/** Events after a cursor, for a client resuming its stream (docs/06 "Events and subscriptions"). */
export async function eventsAfter(db: Database, cursor: number, limit = 500): Promise<OutboxEvent[]> {
  const { rows } = await db.query<Row>(
    "SELECT * FROM outbox WHERE sequence > $1 ORDER BY sequence LIMIT $2",
    [cursor, Math.min(limit, 500)]
  );
  return rows.map(toEvent);
}
