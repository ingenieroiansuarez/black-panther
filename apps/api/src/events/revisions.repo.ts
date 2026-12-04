import { randomUUID } from "node:crypto";
import {
  type Actor,
  type Booking,
  EventDetails,
  EventRevision,
  type Order,
  type RevisionImpact,
} from "@bp/contracts";
import {
  acceptsRevisions,
  assertBookingTransition,
  assertRevisionTransition,
  assertVersion,
  authorize,
  planBookingChange,
  quoteEvent,
  revisionImpact,
} from "@bp/domain";
import { findItem } from "../catalog/catalog.repo";
import {
  BOOKING_SQL,
  createBookings,
  insertOrder,
  ORDER_SQL,
  saveOrder,
  toBooking,
  toOrder,
  type BookingRow,
  type OrderRow,
} from "../commerce/commerce.repo";
import { cardAccount, ORDERS_ACCOUNT, post, walletAccount, walletBalance } from "../commerce/ledger";
import type { Database, Queryable } from "../db/database";
import { syncOrder } from "../fulfillment/fulfillment.repo";
import { moveOrder, releaseStock, saveOrderLines } from "../fulfillment/order-moves";
import { pendingShortItem } from "../fulfillment/pending-substitution";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import { catalogFor, EVENT_SQL, type EventRow } from "./open-events";
import { clock } from "../platform/clock";

/*
 * Event revisions (docs/05 "EventRevision", FLOW-006). The organizer proposes new details against the
 * event version they saw; the events team approves or rejects; an approval applies only on that same
 * version (invariant 4), otherwise the revision becomes CONFLICT and can be rebased. Applying reaches
 * the orders and bookings behind the event (ADR-021, ADR-027 rule 2). Same rules as the simulator.
 *
 * Lock order: the revision first, then orders, their bookings, the wallet's cart row, stock rows,
 * provider calendars, and the event row last (as in M6.5a).
 */

const iso = () => clock.iso();

interface RevisionRow {
  id: string;
  event_id: string;
  base_version: number;
  state: EventRevision["state"];
  proposed_by: string;
  details: EventDetails;
  base_details: EventDetails;
  impact: RevisionImpact;
  note: string;
  decided_by: string | null;
  decision_note: string | null;
  applied_version: number | null;
  rebased_from: string | null;
  created_at: Date;
  decided_at: Date | null;
}
const REVISION_SQL = `SELECT id, event_id, base_version, state, proposed_by, details, base_details, impact, note, decided_by,
                      decision_note, applied_version, rebased_from, created_at, decided_at FROM event_revisions`;
const toRevision = (r: RevisionRow): EventRevision => ({
  id: r.id,
  eventId: r.event_id,
  baseVersion: r.base_version,
  state: r.state,
  proposedBy: r.proposed_by,
  details: r.details,
  impact: r.impact,
  note: r.note,
  ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
  ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
  ...(r.applied_version ? { appliedVersion: r.applied_version } : {}),
  ...(r.rebased_from ? { rebasedFrom: r.rebased_from } : {}),
  createdAt: r.created_at.toISOString(),
  ...(r.decided_at ? { decidedAt: r.decided_at.toISOString() } : {}),
});
const newestFirst = (x: EventRevision, y: EventRevision) =>
  x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1;

async function eventRow(c: Queryable, id: string, lock: "" | " FOR UPDATE" | " FOR SHARE" = "") {
  const { rows } = await c.query<EventRow>(`${EVENT_SQL} WHERE id = $1${lock}`, [id]);
  // jsonb keeps its own key order; parsing restores the schema's, so details compare as JSON text.
  return rows[0] && { ...rows[0], details: EventDetails.parse(rows[0].details) };
}

/**
 * The organizer's own event; anyone else's is not found. Proposing holds it shared, so the event can't
 * finish (and miss the new revision) until the proposal commits.
 */
async function ownEvent(c: Queryable, userId: string, id: string, share = false) {
  const e = await eventRow(c, id, share ? " FOR SHARE" : "");
  if (!e || e.owner_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Event not found");
  return e;
}

async function revisionOrFail(c: Queryable, id: string, lock = false) {
  const { rows } = await c.query<RevisionRow>(`${REVISION_SQL} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [
    id,
  ]);
  if (!rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Revision not found");
  return rows[0];
}

/** Moves a revision to `to` (the caller holds its lock), with any decision fields. */
async function setRevision(
  c: Queryable,
  r: RevisionRow,
  to: EventRevision["state"],
  cid: string,
  extra: Partial<Pick<RevisionRow, "decided_by" | "decision_note" | "decided_at" | "applied_version">> = {}
): Promise<RevisionRow> {
  assertRevisionTransition(r.state, to);
  const next = { ...r, ...extra, state: to };
  await c.query(
    `UPDATE event_revisions SET state = $2, decided_by = $3, decision_note = $4, decided_at = $5, applied_version = $6
      WHERE id = $1`,
    [r.id, to, next.decided_by, next.decision_note, next.decided_at, next.applied_version]
  );
  await appendEvent(c, {
    topic: `event.revision.${to.toLowerCase()}`,
    aggregateType: "EventRevision",
    aggregateId: r.id,
    payload: { eventId: r.event_id, state: to },
    correlationId: cid,
  });
  return next;
}

/**
 * Withdraws the revisions still in review on an event that just finished (completed or cancelled).
 * Callers lock them with `lockReviewing` before any other row.
 */
export async function withdrawReviewing(c: Queryable, rows: readonly RevisionRow[], cid: string) {
  for (const r of rows) await setRevision(c, r, "WITHDRAWN", cid);
}
export async function lockReviewing(c: Queryable, eventId: string): Promise<RevisionRow[]> {
  return (
    await c.query<RevisionRow>(
      `${REVISION_SQL} WHERE event_id = $1 AND state = 'REVIEWING' ORDER BY id FOR UPDATE`,
      [eventId]
    )
  ).rows;
}
/**
 * Under the event lock: a proposal holds the event row while it opens a revision, so once the event is
 * locked the set in review is final. If one was opened after `lockReviewing`, the caller starts over.
 */
export async function sameReviewing(c: Queryable, eventId: string, locked: readonly RevisionRow[]) {
  const { rows } = await c.query<{ id: string }>(
    "SELECT id FROM event_revisions WHERE event_id = $1 AND state = 'REVIEWING' ORDER BY id",
    [eventId]
  );
  if (rows.map((r) => r.id).join() !== locked.map((r) => r.id).join())
    throw new ApiError("VERSION_CONFLICT", "A change was proposed meanwhile; try again");
}

/* ---------- the organizer ---------- */

export async function listMyRevisions(db: Queryable, userId: string, eventId: string) {
  await ownEvent(db, userId, eventId);
  const { rows } = await db.query<RevisionRow>(`${REVISION_SQL} WHERE event_id = $1`, [eventId]);
  return rows.map(toRevision).sort(newestFirst);
}

/** Validates the proposed details and opens a revision in review with its impact (the simulator's rule). */
async function propose(
  c: Queryable,
  userId: string,
  e: EventRow,
  baseVersion: number,
  input: unknown,
  note: string,
  cid: string,
  rebasedFrom?: string
) {
  if (!acceptsRevisions(e.state))
    throw new ApiError("INVALID_TRANSITION", `A ${e.state} event cannot be revised`, { allowedActions: [] });
  assertVersion(e.version, baseVersion);
  const parsed = EventDetails.safeParse(input);
  if (!parsed.success)
    throw new ApiError("VALIDATION_FAILED", "Invalid event details", {
      issues: parsed.error.issues.map((i) => i.path.join(".")),
    });
  const details = parsed.data;
  // Only rescheduling must point to the future; a live event keeps its (past) start time.
  if (details.dateTime !== e.details.dateTime && Date.parse(details.dateTime) <= clock.nowMs())
    throw new ApiError("VALIDATION_FAILED", "Event time must be in the future");
  if (JSON.stringify(details) === JSON.stringify(e.details))
    throw new ApiError("VALIDATION_FAILED", "Nothing changed");
  const impact = revisionImpact(
    e.details,
    details,
    await catalogFor(
      c,
      [...e.details.items, ...details.items].map((i) => i.referenceId)
    )
  );
  const r: RevisionRow = {
    id: randomUUID(),
    event_id: e.id,
    base_version: baseVersion,
    state: "PROPOSED",
    proposed_by: userId,
    details,
    base_details: e.details,
    impact,
    note: note.trim().slice(0, 280),
    decided_by: null,
    decision_note: null,
    applied_version: null,
    rebased_from: rebasedFrom ?? null,
    created_at: new Date(iso()),
    decided_at: null,
  };
  EventRevision.parse(toRevision(r));
  await c.query(
    `INSERT INTO event_revisions (id, event_id, base_version, state, proposed_by, details, base_details, impact, note,
                                  rebased_from, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      r.id,
      r.event_id,
      r.base_version,
      r.state,
      r.proposed_by,
      JSON.stringify(r.details),
      JSON.stringify(r.base_details),
      JSON.stringify(r.impact),
      r.note,
      r.rebased_from,
      r.created_at,
    ]
  );
  await appendEvent(c, {
    topic: "event.revision.proposed",
    aggregateType: "EventRevision",
    aggregateId: r.id,
    payload: { eventId: e.id },
    correlationId: cid,
  });
  await audit(c, { actorId: userId, command: "event.proposeRevision", outcome: "OK", correlationId: cid });
  return toRevision(await setRevision(c, r, "REVIEWING", cid));
}

export const proposeRevision = (
  db: Database,
  userId: string,
  eventId: string,
  input: { baseVersion: number; details: unknown; note: string },
  cid: string
) =>
  db.tx(async (c) =>
    propose(
      c,
      userId,
      await ownEvent(c, userId, eventId, true),
      input.baseVersion,
      input.details,
      input.note,
      cid
    )
  );

export const withdrawRevision = (db: Database, userId: string, id: string, cid: string) =>
  db.tx(async (c) => {
    const r = await revisionOrFail(c, id, true);
    await ownEvent(c, userId, r.event_id);
    const next = await setRevision(c, r, "WITHDRAWN", cid);
    await audit(c, { actorId: userId, command: "event.withdrawRevision", outcome: "OK", correlationId: cid });
    return toRevision(next);
  });

/** Field-level three-way merge: keeps only what the conflicted revision changed from its own base. */
export const rebaseRevision = (db: Database, userId: string, id: string, cid: string) =>
  db.tx(async (c) => {
    const r = await revisionOrFail(c, id, true);
    const e = await ownEvent(c, userId, r.event_id, true);
    if (r.state !== "CONFLICT")
      throw new ApiError("INVALID_TRANSITION", "Only a conflicted revision can be rebased");
    const already = await c.query("SELECT 1 FROM event_revisions WHERE rebased_from = $1", [id]);
    if (already.rowCount) throw new ApiError("VALIDATION_FAILED", "This revision was already rebased");
    const merged: Record<string, unknown> = { ...e.details };
    for (const k of Object.keys(merged) as (keyof EventDetails)[])
      if (JSON.stringify(r.details[k]) !== JSON.stringify(r.base_details[k]))
        merged[k] = structuredClone(r.details[k]);
    return propose(c, userId, e, e.version, merged, r.note, cid, id);
  });

/* ---------- the events team ---------- */

/** Revisions across events for the team; a provider sees those on events it has an order on (event.read). */
export async function listOpsRevisions(db: Queryable, actor: Actor) {
  authorize(actor, "event.read");
  const { rows } = await db.query<RevisionRow>(
    `${REVISION_SQL} r WHERE $1::uuid IS NULL OR EXISTS (
       SELECT 1 FROM events e JOIN orders o ON o.id = ANY(e.order_ids)
        WHERE e.id = r.event_id AND o.provider_id = $1)`,
    [actor.organizationId]
  );
  return rows.map(toRevision).sort(newestFirst);
}

const OPEN_ORDER: Order["state"][] = ["CREATED", "ACCEPTED"];
const byCreated = (x: OrderRow, y: OrderRow) =>
  x.created_at.getTime() - y.created_at.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
const charge = (c: Queryable, row: OrderRow, minor: number) =>
  post(c, {
    userId: row.user_id,
    kind: row.paid_by_wallet ? "DEBIT" : "CARD_PAYMENT",
    amount: { currency: row.currency, minorUnits: minor },
    source: { type: "ORDER", id: row.id },
    reasonKey: "wallet.reason.event_change_charge",
    from: row.paid_by_wallet ? walletAccount(row.user_id) : cardAccount(row.user_id),
    to: ORDERS_ACCOUNT,
  });
const refundTo = (c: Queryable, row: OrderRow, minor: number) =>
  post(c, {
    userId: row.user_id,
    kind: row.paid_by_wallet ? "CREDIT" : "REFUND",
    amount: { currency: row.currency, minorUnits: minor },
    source: { type: "ORDER", id: row.id },
    reasonKey: "wallet.reason.event_change",
    from: ORDERS_ACCOUNT,
    to: row.paid_by_wallet ? walletAccount(row.user_id) : cardAccount(row.user_id),
  });

/** Moves or lengthens a booking as the domain plans it (ADR-027 rule 2); the order follows its bookings. */
async function changeBooking(
  c: Queryable,
  b: Booking,
  change: { start?: string; hours?: number },
  cid: string
) {
  const mode = (
    await c.query<{ confirmation_mode: "AUTO" | "MANUAL" }>(
      "SELECT confirmation_mode FROM organizations WHERE id = $1",
      [b.providerId]
    )
  ).rows[0]?.confirmation_mode;
  const calendar = (
    await c.query<BookingRow>(`${BOOKING_SQL} WHERE provider_id = $1`, [b.providerId])
  ).rows.map(toBooking);
  const plan = planBookingChange(b, change, mode ?? "MANUAL", calendar);
  if (!plan || (plan.start === b.start && plan.hours === b.hours)) return;
  if (plan.state !== b.state) assertBookingTransition(b.state, plan.state);
  await c.query(
    "UPDATE bookings SET starts_at = $2, ends_at = $3, hours = $4, state = $5, version = version + 1 WHERE id = $1",
    [b.id, plan.start, plan.end, plan.hours, plan.state]
  );
  await appendEvent(c, {
    topic: "booking.updated",
    aggregateType: "Booking",
    aggregateId: b.id,
    payload: { type: "booking.rescheduled", orderId: b.orderId, state: plan.state },
    correlationId: cid,
  });
  const order = (await c.query<OrderRow>(`${ORDER_SQL} WHERE id = $1`, [b.orderId])).rows[0]!;
  await syncOrder(c, order, cid);
}

/**
 * Applies an approved revision's item changes to the orders behind the event (ADR-021, the simulator's
 * `applyItemChanges`): added hours extend the service already booked; other increases become a
 * supplementary order per provider; decreases come off orders not yet being prepared, refunded.
 * Anything else refuses the approval as a whole. Returns the event's order ids.
 */
async function applyItemChanges(
  c: Queryable,
  e: EventRow,
  next: EventDetails,
  cid: string
): Promise<string[]> {
  const orders = new Map(
    (
      await c.query<OrderRow>(`${ORDER_SQL} WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [e.order_ids])
    ).rows.map((o) => [o.id, o])
  );
  const bookings = (
    await c.query<BookingRow>(`${BOOKING_SQL} WHERE order_id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [
      e.order_ids,
    ])
  ).rows.map(toBooking);
  // The oldest order carries the checkout, address and delivery window a supplementary order reuses.
  const template = [...orders.values()].sort(byCreated)[0];
  // Orders linked by later checkouts may have been paid differently; if any used the wallet, a change
  // may charge it, so the wallet (its cart row) is locked before stock.
  if ([...orders.values()].some((o) => o.paid_by_wallet))
    await c.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [e.owner_id]);
  const qty = (items: EventDetails["items"], id: string) =>
    items.filter((i) => i.referenceId === id).reduce((n, i) => n + i.quantity, 0);
  const ids = [...new Set([...e.details.items, ...next.items].map((i) => i.referenceId))].sort();
  await c.query(
    "SELECT 1 FROM inventory_levels WHERE item_id = ANY($1::uuid[]) ORDER BY item_id FOR UPDATE",
    [ids]
  );

  const extra = new Map<string, Order["lines"]>();
  const extended: { booking: Booking; delta: number }[] = [];
  const orderIds = [...e.order_ids];
  const back: { itemId: string; quantity: number }[] = [];
  const linePrice = (b: Booking) =>
    toOrder(orders.get(b.orderId)!).lines.find((l) => l.itemId === b.itemId)!.unitPrice;
  for (const id of ids) {
    const delta = qty(next.items, id) - qty(e.details.items, id);
    if (!delta) continue;
    const found = await findItem(c, id);
    if (!found) throw new ApiError("VALIDATION_FAILED", "Unknown catalog item", { itemId: id });
    const item = found.item;
    if (delta > 0) {
      // A hidden listing is not for sale, by any route (ADR-022 §1).
      if (!found.active)
        throw new ApiError("AVAILABILITY_CHANGED", `${item.title} is not available right now`, {
          itemId: id,
        });
      if (item.available !== null && item.available < delta)
        throw new ApiError("AVAILABILITY_CHANGED", `Only ${item.available} of ${item.title} available`, {
          itemId: id,
        });
      // Added hours extend the service already booked: one longer job, not a second clashing booking.
      if (item.kind === "SERVICE") {
        const target = bookings
          .filter(
            (b) =>
              orderIds.includes(b.orderId) &&
              b.itemId === id &&
              ["PENDING_ACCEPTANCE", "CONFIRMED"].includes(b.state) &&
              OPEN_ORDER.includes(orders.get(b.orderId)?.state as Order["state"])
          )
          .sort((x, y) =>
            x.createdAt === y.createdAt ? (x.id < y.id ? -1 : 1) : x.createdAt < y.createdAt ? -1 : 1
          )[0];
        if (target) {
          extended.push({ booking: target, delta });
          continue;
        }
      }
      const lines = extra.get(item.providerId) ?? [];
      lines.push({ itemId: id, kind: item.kind, title: item.title, quantity: delta, unitPrice: item.price });
      extra.set(item.providerId, lines);
      continue;
    }
    if (item.kind === "SERVICE")
      throw new ApiError("VALIDATION_FAILED", "Booked services can't be reduced in a revision; ask support", {
        itemId: id,
      });
    let left = -delta;
    // Newest orders first, so a supplementary order is undone before the original is touched.
    for (const row of [...orders.values()].sort(byCreated).reverse()) {
      if (!OPEN_ORDER.includes(row.state) || left === 0) continue;
      const line = row.lines.find((l) => l.itemId === id);
      if (!line) continue;
      // A line waiting on the customer's substitution answer keeps its quantity until they answer.
      if ((await pendingShortItem(c, row.id)) === id) continue;
      const take = Math.min(left, line.quantity);
      left -= take;
      back.push({ itemId: id, quantity: take });
      const lines = row.lines
        .map((l) => (l.itemId === id ? { ...l, quantity: l.quantity - take } : l))
        .filter((l) => l.quantity > 0);
      if (!lines.length) {
        orders.set(row.id, await moveOrder(c, row, ["CANCEL_REQUESTED", "CANCELLED"], "SYSTEM", cid));
      } else {
        orders.set(row.id, await saveOrderLines(c, row, lines, cid, "order.lines_changed"));
        await refundTo(c, row, line.unitPrice.minorUnits * take);
      }
    }
    if (left > 0)
      throw new ApiError(
        "VALIDATION_FAILED",
        "Some of these items are already being prepared and can't be reduced",
        {
          itemId: id,
        }
      );
  }
  if (extra.size && !template) throw new ApiError("VALIDATION_FAILED", "This event has no order to extend");
  // Each charge is paid the way its order was: a supplementary order like the template, longer hours
  // like the order they extend. The amount charged always equals the order total (ADR-021 §1), and a
  // later refund returns money that was really taken, so the wallet must cover its part.
  const owed =
    (template?.paid_by_wallet
      ? [...extra.values()].flat().reduce((n, l) => n + l.unitPrice.minorUnits * l.quantity, 0)
      : 0) +
    extended
      .filter((x) => orders.get(x.booking.orderId)!.paid_by_wallet)
      .reduce((n, x) => n + linePrice(x.booking).minorUnits * x.delta, 0);
  if (owed > 0 && (await walletBalance(c, e.owner_id)) < owed)
    throw new ApiError("PAYMENT_SIMULATED_DECLINE", "Your demo wallet credit doesn't cover this change");
  await releaseStock(c, back);

  // Provider calendars next, in id order, before any booking is moved, lengthened or created: as in
  // checkout and acceptBooking, so a concurrent booking can't take the same slot (invariant 3).
  const rescheduled = next.dateTime !== e.details.dateTime;
  const calendars = [
    ...new Set([
      ...extra.keys(),
      ...extended.map((x) => x.booking.providerId),
      ...(rescheduled ? bookings.map((b) => b.providerId) : []),
    ]),
  ].sort();
  if (calendars.length)
    await c.query("SELECT 1 FROM organizations WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE", [
      calendars,
    ]);

  for (const { booking: b, delta } of extended) {
    const row = orders.get(b.orderId)!;
    const lines = row.lines.map((l) => (l.itemId === b.itemId ? { ...l, quantity: l.quantity + delta } : l));
    orders.set(row.id, await saveOrderLines(c, row, lines, cid, "order.lines_changed"));
    await charge(c, row, linePrice(b).minorUnits * delta);
    const fresh = (await c.query<BookingRow>(`${BOOKING_SQL} WHERE id = $1`, [b.id])).rows.map(toBooking)[0]!;
    await changeBooking(c, fresh, { hours: b.hours + delta }, cid);
  }

  const providers = [...extra.keys()].sort();
  for (const providerId of providers) {
    const lines = extra.get(providerId)!;
    for (const l of lines)
      await c.query(
        "UPDATE inventory_levels SET available = available - $2 WHERE item_id = $1 AND available IS NOT NULL",
        [l.itemId, l.quantity]
      );
    const at = iso();
    const t = toOrder(template!);
    let o: Order = {
      id: randomUUID(),
      checkoutId: t.checkoutId,
      providerId,
      state: "CREATED",
      version: 1,
      lines,
      total: {
        currency: t.total.currency,
        minorUnits: lines.reduce((n, l) => n + l.unitPrice.minorUnits * l.quantity, 0),
      },
      addressId: t.addressId,
      window: t.window,
      createdAt: at,
      history: [{ state: "CREATED", at, actor: "SYSTEM" }],
    };
    await insertOrder(c, template!.user_id, o, template!.paid_by_wallet);
    // Journaled as the engine does: the organizer's new order, its bookings, then the change it carries.
    await appendEvent(c, {
      topic: "order.created",
      aggregateType: "Order",
      aggregateId: o.id,
      payload: { providerId, state: o.state, actor: template!.user_id },
      correlationId: cid,
    });
    const booked = await createBookings(c, o, template!.user_id, cid, () => next.dateTime);
    if (booked !== o) await saveOrder(c, (o = booked));
    const row = (await c.query<OrderRow>(`${ORDER_SQL} WHERE id = $1`, [o.id])).rows[0]!;
    await charge(c, row, o.total.minorUnits);
    orderIds.push(o.id);
    await appendEvent(c, {
      topic: "order.updated",
      aggregateType: "Order",
      aggregateId: o.id,
      payload: { type: "order.lines_changed", state: o.state, eventId: e.id, supplementary: true },
      correlationId: cid,
    });
  }
  return orderIds.sort();
}

/**
 * The events team decides a revision (event.approve). Rejecting needs a reason. Approving applies it only
 * on the version it was proposed against; otherwise it becomes CONFLICT (invariant 4). A new date or time
 * reaches every booking of the event.
 */
export const decideRevision = (
  db: Database,
  actor: Actor,
  id: string,
  approve: boolean,
  note: string,
  cid: string
) =>
  db.tx(async (c) => {
    authorize(actor, "event.approve");
    const r = await revisionOrFail(c, id, true);
    const e = (await eventRow(c, r.event_id))!;
    if (r.state !== "REVIEWING")
      throw new ApiError("INVALID_TRANSITION", `Revision is ${r.state}`, { allowedActions: [] });
    const decisionNote = note.trim().slice(0, 280);
    const decided = {
      decided_by: actor.id,
      decided_at: new Date(iso()),
      decision_note: decisionNote || null,
    };
    const done = async (row: RevisionRow) => {
      await audit(c, {
        actorId: actor.id,
        organizationId: actor.organizationId,
        command: "event.decideRevision",
        outcome: "OK",
        correlationId: cid,
      });
      return toRevision(row);
    };
    if (!approve) {
      if (!decisionNote) throw new ApiError("VALIDATION_FAILED", "A reason is required");
      return done(await setRevision(c, r, "REJECTED", cid, decided));
    }
    if (!acceptsRevisions(e.state))
      throw new ApiError("INVALID_TRANSITION", `A ${e.state} event cannot be revised`, {
        allowedActions: [],
      });
    if (r.base_version !== e.version) return done(await setRevision(c, r, "CONFLICT", cid, decided));
    const approved = await setRevision(c, r, "APPROVED", cid, decided);
    const version = e.version + 1;
    const orderIds = await applyItemChanges(c, e, r.details, cid);
    if (r.details.dateTime !== e.details.dateTime) {
      const all = (
        await c.query<BookingRow>(`${BOOKING_SQL} WHERE order_id = ANY($1::uuid[]) ORDER BY id`, [orderIds])
      ).rows.map(toBooking);
      for (const b of all) await changeBooking(c, b, { start: r.details.dateTime }, cid);
    }
    // The event row last. Another approval or a checkout may have changed it meanwhile: then nothing changes.
    const now = (await eventRow(c, e.id, " FOR UPDATE"))!;
    if (
      now.version !== e.version ||
      now.state !== e.state ||
      [...now.order_ids].sort().join() !== [...e.order_ids].sort().join()
    )
      throw new ApiError("VERSION_CONFLICT", "The event changed meanwhile; decide again");
    const quote = quoteEvent(
      r.details.items,
      await catalogFor(
        c,
        r.details.items.map((i) => i.referenceId)
      )
    );
    await c.query(
      `UPDATE events SET details = $2, version = $3, order_ids = $4, quote_total_minor = $5, updated_at = $6 WHERE id = $1`,
      [e.id, JSON.stringify(r.details), version, orderIds, quote.total.minorUnits, iso()]
    );
    await appendEvent(c, {
      topic: "event.updated",
      aggregateType: "Event",
      aggregateId: e.id,
      payload: { revisionId: r.id, version, affectedProviderIds: r.impact.affectedProviderIds },
      correlationId: cid,
    });
    return done(await setRevision(c, approved, "APPLIED", cid, { applied_version: version }));
  });
