import { randomUUID } from "node:crypto";
import type { Actor, DeliveryState, Order, OrderTracking, Substitution } from "@bp/contracts";
import {
  assertSubstitutionTransition,
  assertVersion,
  authorize,
  CLOSED_ORDER_STATES,
  SHORTAGE_ORDER_STATES,
  SUBSTITUTION_TTL_MINUTES,
  suggestSubstitute,
  trackingProgress,
} from "@bp/domain";
import { findItem, listItems } from "../catalog/catalog.repo";
import { loadOrder, toOrder, type OrderRow } from "../commerce/commerce.repo";
import { cardAccount, ORDERS_ACCOUNT, post, walletAccount, walletBalance } from "../commerce/ledger";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import { iso, moveOrder, saveOrderLines } from "./order-moves";
import { clock } from "../platform/clock";

/*
 * Substitutions (docs/05 "Substitution", REQ-SUB-01; FLOW-001 step "item short"): the store reports an
 * item it can't supply, Panther AI's deterministic stand-in proposes a curated alternative, and nothing
 * changes until the customer answers. Removing the item, or letting the time limit pass, takes it off the
 * order and refunds it; approving swaps it after revalidating the alternative. Same rules as the
 * simulator, from @bp/domain. Locks: the order first, then the proposal, then the customer's cart (it
 * guards their wallet, as in checkout), then stock rows in item id order.
 */

const SYSTEM = "system";

interface SubRow {
  id: string;
  order_id: string;
  provider_id: string;
  original_item_id: string;
  original_title: string;
  original_unit_minor: number;
  quantity: number;
  proposed_item_id: string | null;
  proposed_title: string | null;
  proposed_unit_minor: number | null;
  currency: string;
  rationale: string[];
  reason: string;
  state: Substitution["state"];
  version: number;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
}
const SUB_SQL = `SELECT id, order_id, provider_id, original_item_id, original_title, original_unit_minor, quantity,
                        proposed_item_id, proposed_title, proposed_unit_minor, currency, rationale, reason, state,
                        version, created_at, expires_at, decided_at FROM substitutions`;

const toSubstitution = (r: SubRow): Substitution => ({
  id: r.id,
  orderId: r.order_id,
  providerId: r.provider_id,
  originalItemId: r.original_item_id,
  originalTitle: r.original_title,
  originalUnitPrice: { currency: r.currency, minorUnits: r.original_unit_minor },
  quantity: r.quantity,
  proposedItemId: r.proposed_item_id,
  proposedTitle: r.proposed_title,
  proposedUnitPrice:
    r.proposed_unit_minor === null ? null : { currency: r.currency, minorUnits: r.proposed_unit_minor },
  rationale: r.rationale,
  reason: r.reason,
  state: r.state,
  version: r.version,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
  ...(r.decided_at ? { decidedAt: r.decided_at.toISOString() } : {}),
});

const newestFirst = "ORDER BY created_at DESC, position DESC";

async function setSub(c: Queryable, x: Substitution, to: Substitution["state"], cid: string) {
  assertSubstitutionTransition(x.state, to);
  const decided = to === "APPROVED" || to === "REJECTED" || to === "EXPIRED";
  const next: Substitution = {
    ...x,
    state: to,
    version: x.version + 1,
    ...(decided ? { decidedAt: iso() } : {}),
  };
  await c.query("UPDATE substitutions SET state = $2, version = $3, decided_at = $4 WHERE id = $1", [
    x.id,
    next.state,
    next.version,
    next.decidedAt ?? null,
  ]);
  await appendEvent(c, {
    topic: "substitution.updated",
    aggregateType: "Substitution",
    aggregateId: x.id,
    payload: { orderId: x.orderId, state: to },
    correlationId: cid,
  });
  return next;
}

/** Money back to wherever the order was paid from: the wallet as credit, otherwise the simulated card. */
const refundTo = (c: Queryable, row: OrderRow, minor: number, reasonKey: string) =>
  post(c, {
    userId: row.user_id,
    kind: row.paid_by_wallet ? "CREDIT" : "REFUND",
    amount: { currency: row.currency, minorUnits: minor },
    source: { type: "ORDER", id: row.id },
    reasonKey,
    from: ORDERS_ACCOUNT,
    to: row.paid_by_wallet ? walletAccount(row.user_id) : cardAccount(row.user_id),
  });

/**
 * The customer didn't take the alternative (or didn't answer in time): the item comes off the order and
 * is refunded. An order left empty is cancelled and refunded in full. An order that already ended is
 * never modified.
 */
async function removeOrderLine(c: Queryable, row: OrderRow, x: Substitution, cid: string) {
  if (CLOSED_ORDER_STATES.includes(row.state)) return;
  // Defensive: an item already off the order is never refunded twice.
  if (!row.lines.some((l) => l.itemId === x.originalItemId)) return;
  const lines = row.lines.filter((l) => l.itemId !== x.originalItemId);
  if (!lines.length) {
    await moveOrder(
      c,
      row,
      row.state === "CANCEL_REQUESTED" ? ["CANCELLED"] : ["CANCEL_REQUESTED", "CANCELLED"],
      "SYSTEM",
      cid
    );
    return;
  }
  await saveOrderLines(c, row, lines, cid, "order.line_removed");
  await refundTo(c, row, x.originalUnitPrice.minorUnits * x.quantity, "wallet.reason.item_removed");
}

/** Locks the proposal's order, then the proposal (the order every command takes them in). */
async function lockSub(c: Queryable, id: string) {
  const peek = await c.query<{ order_id: string }>("SELECT order_id FROM substitutions WHERE id = $1", [id]);
  if (!peek.rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Substitution not found");
  const order = (await loadOrder(c, peek.rows[0].order_id, true))!;
  const x = toSubstitution((await c.query<SubRow>(`${SUB_SQL} WHERE id = $1 FOR UPDATE`, [id])).rows[0]!);
  return { order, x };
}

const isDue = (x: Substitution) =>
  x.state === "AWAITING_APPROVAL" && Date.parse(x.expiresAt) <= clock.nowMs();

/** Expires the proposal if its time limit passed. Returns the order as it is afterwards. */
async function expireIfDue(c: Queryable, order: OrderRow, x: Substitution, cid: string) {
  if (!isDue(x)) return { order, x };
  const next = await setSub(c, x, "EXPIRED", cid);
  await removeOrderLine(c, order, x, cid);
  await audit(c, { actorId: SYSTEM, command: "substitution.expire", outcome: "OK", correlationId: cid });
  return { order: (await loadOrder(c, order.id, true))!, x: next };
}

/** The order's waiting proposal, after expiring it if its time is up. The caller holds the order lock. */
async function pendingFor(c: Queryable, order: OrderRow, cid: string) {
  const r = (
    await c.query<SubRow>(`${SUB_SQL} WHERE order_id = $1 AND state = 'AWAITING_APPROVAL' FOR UPDATE`, [
      order.id,
    ])
  ).rows[0];
  if (!r) return { order, pending: undefined };
  const after = await expireIfDue(c, order, toSubstitution(r), cid);
  return { order: after.order, pending: after.x.state === "AWAITING_APPROVAL" ? after.x : undefined };
}

/**
 * Preparation and hand-over wait for the customer's answer (REQ-SUB-01). Returns the order reloaded,
 * since an expired proposal may just have taken a line off it.
 */
export async function blockOnSubstitution(c: Queryable, orderId: string, cid: string): Promise<OrderRow> {
  const { order, pending } = await pendingFor(c, (await loadOrder(c, orderId, true))!, cid);
  if (pending)
    throw new ApiError(
      "SUBSTITUTION_APPROVAL_REQUIRED",
      "Waiting for the customer to answer a substitution",
      {
        substitutionId: pending.id,
      }
    );
  return order;
}

/**
 * Expires every proposal whose time is up, one order per transaction, in order id order. Runs on a timer
 * (main.ts) and before the lists below, so a customer never sees an answerable proposal that has expired.
 */
export async function expireDueSubstitutions(
  db: Database,
  scope: { userId?: string; providerId?: string } = {}
) {
  const due = await db.query<{ order_id: string }>(
    `SELECT DISTINCT s.order_id FROM substitutions s JOIN orders o ON o.id = s.order_id
      WHERE s.state = 'AWAITING_APPROVAL' AND s.expires_at <= $3
        AND ($1::uuid IS NULL OR o.user_id = $1) AND ($2::uuid IS NULL OR s.provider_id = $2)
      ORDER BY s.order_id`,
    [scope.userId ?? null, scope.providerId ?? null, clock.iso()]
  );
  for (const { order_id } of due.rows)
    await db.tx(async (c) => {
      const order = await loadOrder(c, order_id, true);
      if (order) await pendingFor(c, order, `expiry-${randomUUID()}`);
    });
  return due.rows.length;
}

/* ---------- customer ---------- */

export async function listMySubstitutions(db: Database, userId: string): Promise<Substitution[]> {
  await expireDueSubstitutions(db, { userId });
  const { rows } = await db.query<SubRow>(
    `${SUB_SQL} WHERE order_id IN (SELECT id FROM orders WHERE user_id = $1) ${newestFirst}`,
    [userId]
  );
  return rows.map(toSubstitution);
}

/**
 * The customer answers. Approval revalidates the alternative's listing, price and stock and applies only
 * if all still hold (docs/05); the price difference is settled where the order was paid from.
 */
export const decideSubstitution = (
  db: Database,
  userId: string,
  id: string,
  approve: boolean,
  v: number | undefined,
  cid: string
) =>
  db.tx(async (c) => {
    const locked = await lockSub(c, id);
    // Someone else's proposal is not found, so ids reveal nothing.
    if (locked.order.user_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Substitution not found");
    assertVersion(locked.x.version, v);
    const { order: row, x } = await expireIfDue(c, locked.order, locked.x, cid);
    if (locked.x.state === "AWAITING_APPROVAL" && x.state === "EXPIRED") return x;
    if (x.state !== "AWAITING_APPROVAL")
      throw new ApiError("INVALID_TRANSITION", `This proposal is already ${x.state}`, { allowedActions: [] });

    const done = async (next: Substitution) => {
      await audit(c, {
        actorId: userId,
        command: approve ? "substitution.approve" : "substitution.reject",
        outcome: "OK",
        correlationId: cid,
      });
      return next;
    };
    if (!approve) {
      const next = await setSub(c, x, "REJECTED", cid);
      await removeOrderLine(c, row, x, cid);
      return done(next);
    }
    if (!x.proposedItemId || !x.proposedUnitPrice)
      throw new ApiError("VALIDATION_FAILED", "There is no alternative to approve; remove the item");

    // Revalidate the alternative as it is now.
    const listing = (
      await c.query<{ active: boolean; price_minor: number; title: string }>(
        "SELECT active, price_minor, title FROM catalog_items WHERE id = $1",
        [x.proposedItemId]
      )
    ).rows[0];
    if (!listing) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found");
    if (!listing.active)
      throw new ApiError("AVAILABILITY_CHANGED", "The alternative is no longer offered", {
        itemId: x.proposedItemId,
      });
    if (listing.price_minor !== x.proposedUnitPrice.minorUnits)
      throw new ApiError("AVAILABILITY_CHANGED", "The alternative's price changed", {
        itemId: x.proposedItemId,
      });

    // One line per item: if the order already has the replacement, the units join that line at its price.
    const existing = row.lines.find((l) => l.itemId === x.proposedItemId);
    const newUnit = existing ? existing.unitPrice.minorUnits : listing.price_minor;
    const diff = (newUnit - x.originalUnitPrice.minorUnits) * x.quantity;
    if (row.paid_by_wallet && diff > 0) {
      // The cart row guards the wallet, exactly as checkout takes it, so two spends can't both pass.
      await c.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [userId]);
    }
    const stock = (
      await c.query<{ available: number }>(
        "SELECT available FROM inventory_levels WHERE item_id = $1 FOR UPDATE",
        [x.proposedItemId]
      )
    ).rows[0];
    if (stock && stock.available < x.quantity)
      throw new ApiError("AVAILABILITY_CHANGED", "The alternative is no longer in stock", {
        itemId: x.proposedItemId,
      });
    if (row.paid_by_wallet && diff > 0 && (await walletBalance(c, userId)) < diff)
      throw new ApiError(
        "PAYMENT_SIMULATED_DECLINE",
        "Your demo wallet credit doesn't cover the price difference"
      );

    if (stock)
      await c.query("UPDATE inventory_levels SET available = available - $2 WHERE item_id = $1", [
        x.proposedItemId,
        x.quantity,
      ]);
    const lines: Order["lines"] = existing
      ? row.lines
          .filter((l) => l.itemId !== x.originalItemId)
          .map((l) => (l.itemId === x.proposedItemId ? { ...l, quantity: l.quantity + x.quantity } : l))
      : row.lines.map((l) =>
          l.itemId === x.originalItemId
            ? {
                ...l,
                itemId: x.proposedItemId!,
                title: listing.title,
                unitPrice: { currency: row.currency, minorUnits: listing.price_minor },
              }
            : l
        );
    await saveOrderLines(c, row, lines, cid, "order.line_substituted");
    const amount = { currency: row.currency, minorUnits: Math.abs(diff) };
    const source = { type: "ORDER" as const, id: row.id };
    if (diff > 0)
      // Pricier: the difference is paid where the order was paid from (simulated; the card is outside the platform).
      await post(c, {
        userId,
        kind: row.paid_by_wallet ? "DEBIT" : "CARD_PAYMENT",
        amount,
        source,
        reasonKey: "wallet.reason.substitution_pricier",
        from: row.paid_by_wallet ? walletAccount(userId) : cardAccount(userId),
        to: ORDERS_ACCOUNT,
      });
    if (diff < 0) await refundTo(c, row, -diff, "wallet.reason.substitution_cheaper");
    return done(await setSub(c, x, "APPROVED", cid));
  });

/** What the customer may see of the order's delivery: state, the driver's display name and progress. */
export async function orderTracking(db: Queryable, userId: string, orderId: string): Promise<OrderTracking> {
  const row = await loadOrder(db, orderId);
  if (!row || row.user_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
  const o = toOrder(row);
  const d = (
    await db.query<{ state: DeliveryState; updated_at: Date; driver_name: string | null }>(
      `SELECT d.state, d.updated_at, u.display_name AS driver_name
         FROM deliveries d LEFT JOIN users u ON u.id = d.driver_id WHERE d.order_id = $1`,
      [orderId]
    )
  ).rows[0];
  return {
    orderId,
    deliveryState: d?.state ?? null,
    driverName: d?.driver_name ?? null,
    progress: trackingProgress(d?.state ?? null, o.state),
    updatedAt: d ? d.updated_at.toISOString() : o.history.at(-1)!.at,
  };
}

/* ---------- store ---------- */

export async function listProviderSubstitutions(db: Database, actor: Actor): Promise<Substitution[]> {
  authorize(actor, "order.read");
  const providerId = actor.organizationId && actor.role !== "DRIVER" ? actor.organizationId : null;
  await expireDueSubstitutions(db, providerId ? { providerId } : {});
  const { rows } = await db.query<SubRow>(
    `${SUB_SQL} WHERE ($1::uuid IS NULL OR provider_id = $1) ${newestFirst}`,
    [providerId]
  );
  return rows.map(toSubstitution);
}

/**
 * The store can't supply an item. Its stock drops to zero so nobody else is sold it, and the stand-in
 * proposes a curated alternative from the same store that is listed and in stock (or none).
 */
export const reportShortage = (
  db: Database,
  actor: Actor,
  orderId: string,
  itemId: string,
  reason: string,
  v: number | undefined,
  cid: string
) =>
  db.tx(async (c) => {
    const locked = await loadOrder(c, orderId, true);
    if (!locked) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
    authorize(actor, "substitution.propose", locked.provider_id);
    assertVersion(locked.version, v);
    // A proposal whose time ran out expires first: it may just have taken a line off (or emptied) the
    // order, so everything below is checked on the order as it is afterwards.
    const { order: found, pending } = await pendingFor(c, locked, cid);
    if (!SHORTAGE_ORDER_STATES.includes(found.state))
      throw new ApiError("INVALID_TRANSITION", `A ${found.state} order cannot change its items`, {
        allowedActions: [],
      });
    const line = found.lines.find((l) => l.itemId === itemId);
    if (!line) throw new ApiError("RESOURCE_NOT_FOUND", "Item is not on this order");
    if (line.kind !== "PRODUCT" && line.kind !== "RENTAL")
      throw new ApiError("VALIDATION_FAILED", "Only stocked items can be substituted");
    if (!reason.trim()) throw new ApiError("VALIDATION_FAILED", "A reason is required");
    if (pending) throw new ApiError("VALIDATION_FAILED", "This order already has a substitution waiting");

    // The shelf is empty.
    await c.query("UPDATE inventory_levels SET available = 0 WHERE item_id = $1", [itemId]);
    const original = (await findItem(c, itemId))!.item;
    const similar = (
      await c.query<{ similar_item_id: string }>(
        "SELECT similar_item_id FROM catalog_similar_items WHERE item_id = $1 ORDER BY rank",
        [itemId]
      )
    ).rows.map((r) => r.similar_item_id);
    // Only listed items: a hidden listing is not for sale, so it is never offered.
    const pick = suggestSubstitute(original, line.quantity, await listItems(c), { [itemId]: similar });

    const at = clock.now();
    const x: Substitution = {
      id: randomUUID(),
      orderId,
      providerId: found.provider_id,
      originalItemId: itemId,
      originalTitle: line.title,
      originalUnitPrice: line.unitPrice,
      quantity: line.quantity,
      proposedItemId: pick.item?.id ?? null,
      proposedTitle: pick.item?.title ?? null,
      proposedUnitPrice: pick.item?.price ?? null,
      rationale: pick.rationale,
      reason: reason.trim().slice(0, 280),
      // Detected, then proposed, then waiting for the customer: three steps, one command.
      state: "AWAITING_APPROVAL",
      version: 3,
      createdAt: at.toISOString(),
      expiresAt: new Date(at.getTime() + SUBSTITUTION_TTL_MINUTES * 60_000).toISOString(),
    };
    await c.query(
      `INSERT INTO substitutions (id, order_id, provider_id, original_item_id, original_title, original_unit_minor,
                                  quantity, proposed_item_id, proposed_title, proposed_unit_minor, currency, rationale,
                                  reason, state, version, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        x.id,
        x.orderId,
        x.providerId,
        x.originalItemId,
        x.originalTitle,
        x.originalUnitPrice.minorUnits,
        x.quantity,
        x.proposedItemId,
        x.proposedTitle,
        x.proposedUnitPrice?.minorUnits ?? null,
        x.originalUnitPrice.currency,
        JSON.stringify(x.rationale),
        x.reason,
        x.state,
        x.version,
        x.createdAt,
        x.expiresAt,
      ]
    );
    await appendEvent(c, {
      topic: "substitution.updated",
      aggregateType: "Substitution",
      aggregateId: x.id,
      payload: { orderId, state: x.state },
      correlationId: cid,
    });
    await audit(c, {
      actorId: actor.id,
      organizationId: actor.organizationId,
      command: "substitution.propose",
      outcome: "OK",
      correlationId: cid,
    });
    return x;
  });
