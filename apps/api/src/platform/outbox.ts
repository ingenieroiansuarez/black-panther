import { randomUUID } from "node:crypto";
import type { Database, Queryable } from "../db/database";

export interface OutboxEvent {
  /** Publication order: the cursor a client resumes from. Set once the event is published. */
  position: number;
  id: string;
  topic: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  correlationId: string;
  occurredAt: string;
}

interface Row {
  position: string | null;
  id: string;
  topic: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: unknown;
  correlation_id: string;
  occurred_at: Date;
}

const toEvent = (r: Row, position = Number(r.position)): OutboxEvent => ({
  position,
  id: r.id,
  topic: r.topic,
  aggregateType: r.aggregate_type,
  aggregateId: r.aggregate_id,
  payload: r.payload,
  correlationId: r.correlation_id,
  occurredAt: r.occurred_at.toISOString(),
});

/** Any fixed number: the advisory lock that makes the publisher a single writer. */
const PUBLISHER_LOCK = 46_210_002;

/**
 * Records a domain event in the caller's transaction (docs/03 "transactional outbox"): if the change
 * rolls back, so does its event, and no event is published for a change that never happened.
 */
export async function appendEvent(
  client: Queryable,
  e: { topic: string; aggregateType: string; aggregateId: string; payload: unknown; correlationId: string }
): Promise<{ id: string }> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO outbox (id, topic, aggregate_type, aggregate_id, payload, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, e.topic, e.aggregateType, e.aggregateId, JSON.stringify(e.payload), e.correlationId]
  );
  return { id };
}

/**
 * Publishes up to `limit` committed, unpublished events, oldest first, and gives each a `position`.
 * Only one publisher runs at a time (a transaction-scoped advisory lock; others return 0 at once), so
 * positions are assigned and committed in the same order and a reader's cursor never skips an event.
 * If the handler throws, nothing is marked and the next drain retries the same events. Delivery is at
 * least once: consumers dedupe by event id (docs/03).
 */
export async function drainOutbox(
  db: Database,
  handler: (events: OutboxEvent[]) => Promise<void>,
  limit = 100
): Promise<number> {
  return db.tx(async (client) => {
    const { rows: lock } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock($1) AS ok", [
      PUBLISHER_LOCK,
    ]);
    if (!lock[0]!.ok) return 0;
    const { rows } = await client.query<Row & { sequence: string }>(
      "SELECT * FROM outbox WHERE published_at IS NULL ORDER BY sequence LIMIT $1",
      [limit]
    );
    if (!rows.length) return 0;
    // Under the publisher lock these values are ascending; a rolled-back drain leaves a gap, never a reorder.
    const { rows: next } = await client.query<{ p: string }>(
      "SELECT nextval('outbox_position') AS p FROM generate_series(1, $1)",
      [rows.length]
    );
    const positions = next.map((n) => Number(n.p)).sort((a, b) => a - b);
    await handler(rows.map((r, i) => toEvent(r, positions[i])));
    await client.query(
      `UPDATE outbox SET position = p.position, published_at = now()
         FROM unnest($1::bigint[], $2::bigint[]) AS p(sequence, position)
        WHERE outbox.sequence = p.sequence`,
      [rows.map((r) => r.sequence), positions]
    );
    return rows.length;
  });
}

/** Published events after a cursor, for a client resuming its stream (docs/06 "Events and subscriptions"). */
export async function eventsAfter(db: Database, cursor: number, limit = 500): Promise<OutboxEvent[]> {
  const { rows } = await db.query<Row>(
    "SELECT * FROM outbox WHERE position > $1 ORDER BY position LIMIT $2",
    [cursor, Math.min(limit, 500)]
  );
  return rows.map((r) => toEvent(r));
}
