import type { Order } from "@bp/contracts";
import { REFUNDED_ENDINGS, remainingPath, transitionOrder } from "@bp/domain";
import { appendOrderSteps, saveOrder, toOrder, type OrderRow } from "../commerce/commerce.repo";
import { refundOrder } from "../commerce/ledger";
import type { Queryable } from "../db/database";
import { appendEvent } from "../platform/outbox";
import { retirePendingSubstitution } from "./pending-substitution";
import { clock } from "../platform/clock";

/*
 * Order moves shared by the fulfillment and substitution commands. Callers hold the order's row lock.
 */

export type Who = "PROVIDER" | "SYSTEM" | "CUSTOMER";
export const iso = () => clock.iso();

/**
 * Walks the order along `path` (steps already passed are skipped). An order that ends unfulfilled is
 * refunded (to the wallet when the wallet paid, otherwise to the simulated card) and a substitution
 * still waiting on it expires: there is nothing left to substitute.
 */
export async function moveOrder(
  c: Queryable,
  row: OrderRow,
  path: Order["state"][],
  who: Who,
  correlationId: string,
  actor?: string
): Promise<OrderRow> {
  let o = toOrder(row);
  const steps = remainingPath(o.state, path);
  for (const to of steps) {
    o = transitionOrder(o, to, who, iso());
    if (REFUNDED_ENDINGS.includes(to)) {
      await retirePendingSubstitution(c, o.id, correlationId);
      await refundOrder(
        c,
        { id: o.id, userId: row.user_id, total: o.total, paidByWallet: row.paid_by_wallet },
        `wallet.reason.order_${to.toLowerCase()}`
      );
    }
  }
  if (steps.length) {
    await saveOrder(c, o);
    await appendOrderSteps(c, row.history.length, o, correlationId, actor);
  }
  return { ...row, state: o.state, version: o.version, history: o.history };
}

/** Puts stock back on the shelf, in item id order (the order checkout locks stock rows in). */
export async function releaseStock(c: Queryable, lines: readonly { itemId: string; quantity: number }[]) {
  const byItem = [...lines].sort((x, y) => (x.itemId < y.itemId ? -1 : x.itemId > y.itemId ? 1 : 0));
  for (const l of byItem)
    await c.query("UPDATE inventory_levels SET available = available + $2 WHERE item_id = $1", [
      l.itemId,
      l.quantity,
    ]);
}

/** A change to what the order holds (a line removed or substituted): new lines, total and version. */
export async function saveOrderLines(
  c: Queryable,
  row: OrderRow,
  lines: Order["lines"],
  correlationId: string,
  type: "order.lines_changed" | "order.line_substituted" | "order.line_removed"
): Promise<OrderRow> {
  const total = lines.reduce((n, l) => n + l.unitPrice.minorUnits * l.quantity, 0);
  const version = row.version + 1;
  await c.query("UPDATE orders SET lines = $2, total_minor = $3, version = $4 WHERE id = $1", [
    row.id,
    JSON.stringify(lines),
    total,
    version,
  ]);
  await appendEvent(c, {
    topic: "order.updated",
    aggregateType: "Order",
    aggregateId: row.id,
    payload: { type, state: row.state, lines: lines.length },
    correlationId,
  });
  return { ...row, lines, total_minor: total, version };
}
