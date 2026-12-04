import type { Queryable } from "../db/database";
import { appendEvent } from "../platform/outbox";
import { clock } from "../platform/clock";

/*
 * The two things other order commands need to know about a substitution still waiting on the
 * customer (REQ-SUB-01). Kept apart from the substitution commands so the order code can use them
 * without depending on them. Callers already hold the order's row lock.
 */

/** The item reported short on this order, while its proposal still waits for the customer. */
export async function pendingShortItem(c: Queryable, orderId: string): Promise<string | undefined> {
  const { rows } = await c.query<{ original_item_id: string }>(
    "SELECT original_item_id FROM substitutions WHERE order_id = $1 AND state = 'AWAITING_APPROVAL'",
    [orderId]
  );
  return rows[0]?.original_item_id;
}

/** Lines whose stock goes back on the shelf: a line reported short stays off it (the shelf is empty). */
export async function releasableLines<L extends { itemId: string }>(
  c: Queryable,
  orderId: string,
  lines: readonly L[]
): Promise<L[]> {
  const short = await pendingShortItem(c, orderId);
  return lines.filter((l) => l.itemId !== short);
}

/** An order that ended has nothing left to substitute: its waiting proposal expires with it. */
export async function retirePendingSubstitution(c: Queryable, orderId: string, correlationId: string) {
  const { rows } = await c.query<{ id: string }>(
    `UPDATE substitutions SET state = 'EXPIRED', version = version + 1, decided_at = $2
      WHERE order_id = $1 AND state = 'AWAITING_APPROVAL' RETURNING id`,
    [orderId, clock.iso()]
  );
  for (const r of rows)
    await appendEvent(c, {
      topic: "substitution.updated",
      aggregateType: "Substitution",
      aggregateId: r.id,
      payload: { orderId, state: "EXPIRED" },
      correlationId,
    });
}
