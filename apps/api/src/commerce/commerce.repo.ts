import { randomUUID } from "node:crypto";
import {
  Address,
  type Actor,
  type Booking,
  type Cart,
  type CartLine,
  type CheckoutSession,
  type ConfirmCheckout,
  type CreateCheckoutSession,
  type NewAddress,
  Order,
} from "@bp/contracts";
import {
  addLine,
  assertCheckoutTransition,
  assertVersion,
  authorize,
  canRequestCancel,
  cartTotal,
  findBookingConflict,
  findIssues,
  isEventClosed,
  orderGroups,
  removeCommitted,
  removeLine,
  startCheckout,
  transitionOrder,
  updateLine,
  type OpsAction,
} from "@bp/domain";
import type { PoolClient } from "pg";
import { findItem } from "../catalog/catalog.repo";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import { releasableLines, retirePendingSubstitution } from "../fulfillment/pending-substitution";
import {
  eventStarts,
  EVENT_SQL,
  loadDraftLines,
  openEventsFor,
  saveDraftLines,
  type EventRow,
} from "../events/open-events";
import { cardAccount, ORDERS_ACCOUNT, post, refundOrder, walletAccount, walletBalance } from "./ledger";
import type { PaymentAdapter } from "./payment-adapter";
import { clock } from "../platform/clock";

/*
 * Cart, addresses, checkout and orders (docs/06 "Cart", "Checkout", "Orders"; REQ-CHK-01). The rules
 * are the ones the simulator runs, from @bp/domain; this module adds storage, row locks and money.
 */

const HOUR = 3_600_000;
const iso = () => clock.iso();

/* ---------- cart ---------- */

async function ensureCart(c: Queryable, userId: string) {
  await c.query("INSERT INTO carts (id, user_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", [
    randomUUID(),
    userId,
  ]);
}

export async function loadCart(c: Queryable, userId: string, lock = false): Promise<Cart> {
  await ensureCart(c, userId);
  const { rows } = await c.query<{ id: string; version: number; lines: CartLine[] }>(
    `SELECT id, version, lines FROM carts WHERE user_id = $1${lock ? " FOR UPDATE" : ""}`,
    [userId]
  );
  return rows[0]!;
}

export async function saveCart(c: Queryable, userId: string, cart: Cart) {
  await c.query("UPDATE carts SET version = $2, lines = $3 WHERE user_id = $1", [
    userId,
    cart.version,
    JSON.stringify(cart.lines),
  ]);
}

export const getCart = (db: Database, userId: string) => db.tx((c) => loadCart(c, userId));

/** Applies one cart rule under the cart's row lock, so two tabs never lose each other's change. */
const changeCart = (
  db: Database,
  userId: string,
  change: (cart: Cart, c: Queryable) => Promise<Cart> | Cart
) =>
  db.tx(async (c) => {
    const next = await change(await loadCart(c, userId, true), c);
    await saveCart(c, userId, next);
    return next;
  });

export const addToCart = (db: Database, userId: string, itemId: string, quantity: number) =>
  changeCart(db, userId, async (cart, c) => {
    const found = await findItem(c, itemId);
    if (!found) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found");
    // A package has no date or guests of its own: it is bought through an event draft (REQ-EVT-01).
    if (found.item.kind === "PACKAGE")
      throw new ApiError("VALIDATION_FAILED", "Packages are booked through the event planner");
    if (!found.active)
      throw new ApiError("AVAILABILITY_CHANGED", "This item is not available right now", { itemId });
    // An event's line belongs to that event: more of it is changed through the event, not added here.
    const line = cart.lines.find((l) => l.itemId === itemId);
    if (line && (await loadDraftLines(c, userId))[line.id])
      throw new ApiError("VALIDATION_FAILED", "This item is in your cart for an event", { itemId });
    return addLine(cart, found.item, quantity, randomUUID);
  });

export const updateCartLine = (
  db: Database,
  userId: string,
  lineId: string,
  patch: { quantity?: number; selected?: boolean }
) => changeCart(db, userId, (cart) => updateLine(cart, lineId, patch));

export const removeCartLine = (db: Database, userId: string, lineId: string) =>
  changeCart(db, userId, (cart) => removeLine(cart, lineId));

/* ---------- addresses ---------- */

interface AddressRow {
  id: string;
  label: string;
  line1: string;
  city: string;
  postal_code: string;
  delivery_notes: string | null;
}
const toAddress = (r: AddressRow): Address => ({
  id: r.id,
  label: r.label,
  line1: r.line1,
  city: r.city,
  postalCode: r.postal_code,
  ...(r.delivery_notes !== null ? { deliveryNotes: r.delivery_notes } : {}),
});

export async function listAddresses(db: Queryable, userId: string): Promise<Address[]> {
  const { rows } = await db.query<AddressRow>(
    "SELECT id, label, line1, city, postal_code, delivery_notes FROM addresses WHERE user_id = $1 ORDER BY position",
    [userId]
  );
  return rows.map(toAddress);
}

export async function addAddress(db: Queryable, userId: string, a: NewAddress, id = randomUUID()) {
  await db.query(
    `INSERT INTO addresses (id, user_id, label, line1, city, postal_code, delivery_notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, userId, a.label, a.line1, a.city, a.postalCode, a.deliveryNotes ?? null]
  );
  return Address.parse({ ...a, id });
}

/* ---------- checkout ---------- */

/** Live availability for the cart's items; with `lock`, their stock rows stay locked until commit. */
async function availabilityOf(c: Queryable, itemIds: readonly string[], lock = false) {
  const ids = [...new Set(itemIds)].sort();
  if (lock) {
    // Stock rows in id order, so two checkouts over the same items never deadlock.
    await c.query(
      "SELECT 1 FROM inventory_levels WHERE item_id = ANY($1::uuid[]) ORDER BY item_id FOR UPDATE",
      [ids]
    );
  }
  const { rows } = await c.query<{ id: string; active: boolean; available: number | null }>(
    `SELECT ci.id, ci.active, i.available FROM catalog_items ci
       LEFT JOIN inventory_levels i ON i.item_id = ci.id
      WHERE ci.id = ANY($1::uuid[])`,
    [ids]
  );
  const byId = new Map(rows.map((r) => [r.id, r.active ? r.available : 0]));
  // null is a slot-based item (no stock count); an unknown item counts as none left.
  return (itemId: string) => (byId.has(itemId) ? byId.get(itemId)! : 0);
}

async function loadSession(c: Queryable, userId: string, id: string, lock = false) {
  const { rows } = await c.query<{ session: CheckoutSession }>(
    `SELECT session FROM checkout_sessions WHERE id = $1 AND user_id = $2${lock ? " FOR UPDATE" : ""}`,
    [id, userId]
  );
  if (!rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Checkout not found");
  return rows[0].session;
}

async function saveSession(c: Queryable, cs: CheckoutSession) {
  await c.query("UPDATE checkout_sessions SET state = $2, session = $3 WHERE id = $1", [
    cs.id,
    cs.state,
    JSON.stringify(cs),
  ]);
}

/** Checks the selected lines again against live stock (same rule as the simulator's `revalidate`). */
function revalidate(
  cs: CheckoutSession,
  cart: Cart,
  available: (itemId: string) => number | null,
  draftLines: Record<string, string>
) {
  const lines = cart.lines.filter((l) => cs.selectedLineIds.includes(l.id));
  if (!lines.length) return { ...cs, state: "CANCELLED" as const, issues: [] };
  const issues = findIssues(lines, available);
  return {
    ...cs,
    state: issues.length ? ("REQUIRES_ACTION" as const) : ("AWAITING_PAYMENT" as const),
    selectedLineIds: lines.map((l) => l.id),
    groups: orderGroups(lines, (l) => draftLines[l]),
    issues,
    total: cartTotal(lines),
  };
}

export async function createCheckout(
  c: PoolClient,
  userId: string,
  req: CreateCheckoutSession,
  /** The development simulation's STOCK_DROP fault: a selected item loses stock just before checkout. */
  stockDrop = false
) {
  const cart = await loadCart(c, userId, true);
  if (req.cartId !== cart.id) throw new ApiError("RESOURCE_NOT_FOUND", "Cart not found");
  if (stockDrop) {
    for (const l of cart.lines.filter((x) => req.selectedLineIds.includes(x.id))) {
      const hit = await c.query(
        "UPDATE inventory_levels SET available = GREATEST(0, $2::int - 1) WHERE item_id = $1 AND available IS NOT NULL",
        [l.itemId, l.quantity]
      );
      if (hit.rowCount) break;
    }
  }
  const available = await availabilityOf(
    c,
    cart.lines.map((l) => l.itemId)
  );
  const draftLines = await loadDraftLines(c, userId);
  const cs = startCheckout(cart, req.selectedLineIds, req.mode, available, randomUUID, (l) => draftLines[l]);
  await c.query("INSERT INTO checkout_sessions (id, user_id, state, session) VALUES ($1, $2, $3, $4)", [
    cs.id,
    userId,
    cs.state,
    JSON.stringify(cs),
  ]);
  return cs;
}

export const getCheckout = (db: Queryable, userId: string, id: string) => loadSession(db, userId, id);

export const resolveCheckoutIssue = (
  db: Database,
  userId: string,
  id: string,
  lineId: string,
  action: "ACCEPT_AVAILABLE" | "REMOVE"
) =>
  db.tx(async (c) => {
    const cs = await loadSession(c, userId, id, true);
    if (cs.state !== "REQUIRES_ACTION")
      throw new ApiError("INVALID_TRANSITION", "Checkout has no pending issues");
    const issue = cs.issues.find((i) => i.lineId === lineId);
    if (!issue) throw new ApiError("RESOURCE_NOT_FOUND", "No issue for that line");
    let cart = await loadCart(c, userId, true);
    let selected = cs.selectedLineIds;
    if (action === "ACCEPT_AVAILABLE" && issue.available > 0) {
      cart = updateLine(cart, lineId, { quantity: issue.available });
    } else {
      cart = removeLine(cart, lineId);
      selected = selected.filter((l) => l !== lineId);
    }
    await saveCart(c, userId, cart);
    // Removing the last selected line ends the session; it keeps its original selection so the record
    // shows what was abandoned (the contract needs at least one id).
    const next: CheckoutSession = selected.length
      ? revalidate(
          { ...cs, selectedLineIds: selected },
          cart,
          await availabilityOf(
            c,
            cart.lines.map((l) => l.itemId)
          ),
          await loadDraftLines(c, userId)
        )
      : { ...cs, state: "CANCELLED", issues: [], groups: [], total: { ...cs.total, minorUnits: 0 } };
    next.retainedLineIds = cart.lines.filter((l) => !next.selectedLineIds.includes(l.id)).map((l) => l.id);
    await saveSession(c, next);
    return next;
  });

export const cancelCheckout = (db: Database, userId: string, id: string) =>
  db.tx(async (c) => {
    const cs = await loadSession(c, userId, id, true);
    assertCheckoutTransition(cs.state, "CANCELLED");
    const next: CheckoutSession = { ...cs, state: "CANCELLED" };
    await saveSession(c, next);
    return next;
  });

/** A completed or cancelled event takes no more purchases (its lines stay in the cart to be removed). */
async function refuseClosedEvents(
  c: Queryable,
  lineIds: readonly string[],
  draftLines: Record<string, string>
) {
  const drafts = [...new Set(lineIds.flatMap((l) => (draftLines[l] ? [draftLines[l]] : [])))];
  if (!drafts.length) return;
  const { rows } = await c.query<EventRow>(`${EVENT_SQL} WHERE draft_id = ANY($1::uuid[])`, [drafts]);
  const closed = rows.find((e) => isEventClosed(e.state));
  if (closed)
    throw new ApiError(
      "INVALID_TRANSITION",
      `This event is ${closed.state}; remove its items from the cart`,
      {
        eventId: closed.id,
        allowedActions: [],
      }
    );
}

/**
 * Confirms a checkout (FLOW-001, docs/06 "partial checkout"): revalidates under row locks on the cart
 * and on every stock row involved, takes the simulated payment, reserves stock, creates one order per
 * provider and the bookings for its services, and removes only the committed lines from the cart.
 * Runs inside the caller's idempotent transaction, so a retry never creates a second set of orders.
 */
export async function confirmCheckout(
  c: PoolClient,
  userId: string,
  id: string,
  req: ConfirmCheckout,
  payments: PaymentAdapter,
  correlationId: string
): Promise<CheckoutSession> {
  let cs = await loadSession(c, userId, id, true);
  // Only an open session can be confirmed; revalidation must never reopen a terminal one.
  if (cs.state !== "AWAITING_PAYMENT" && cs.state !== "REQUIRES_ACTION")
    throw new ApiError("INVALID_TRANSITION", `Checkout is ${cs.state}`, { allowedActions: [] });
  const owns = await c.query("SELECT 1 FROM addresses WHERE id = $1 AND user_id = $2", [
    req.addressId,
    userId,
  ]);
  if (!owns.rowCount) throw new ApiError("VALIDATION_FAILED", "Unknown address");
  if (req.window.kind === "SCHEDULED" && (!req.window.start || new Date(req.window.start) <= clock.now()))
    throw new ApiError("VALIDATION_FAILED", "Scheduled time must be in the future");

  const cart = await loadCart(c, userId, true);
  const draftLines = await loadDraftLines(c, userId);
  await refuseClosedEvents(c, cs.selectedLineIds, draftLines);
  const stock = await availabilityOf(
    c,
    cart.lines.map((l) => l.itemId),
    true
  );
  cs = revalidate(cs, cart, stock, draftLines);
  if (cs.state !== "AWAITING_PAYMENT") {
    // Availability changed since validation: the issues go back to the customer to decide.
    await saveSession(c, cs);
    return cs;
  }
  assertCheckoutTransition(cs.state, "PROCESSING");

  const fail = async (failureCode: string) => {
    const failed: CheckoutSession = { ...cs, state: "FAILED", failureCode };
    await saveSession(c, failed);
    await audit(c, {
      actorId: userId,
      command: "checkout.confirm",
      outcome: "REFUSED",
      errorCode: failureCode,
      correlationId,
    });
    return failed; // the cart is untouched; the customer can start a new checkout
  };
  if (req.paymentMethod === "SIM_WALLET") {
    // The demo wallet pays only when its balance covers the whole total (no split payments).
    if ((await walletBalance(c, userId)) < cs.total.minorUnits) return fail("WALLET_INSUFFICIENT");
    await post(c, {
      userId,
      kind: "DEBIT",
      amount: cs.total,
      source: { type: "CHECKOUT", id: cs.id },
      reasonKey: "wallet.reason.paid_order",
      from: walletAccount(userId),
      to: ORDERS_ACCOUNT,
    });
  } else {
    const ok = await payments.charge({
      method: req.paymentMethod,
      amountMinor: cs.total.minorUnits,
      reference: cs.id,
    });
    if (!ok) return fail("PAYMENT_SIMULATED_DECLINE");
    await post(c, {
      userId,
      kind: "CARD_PAYMENT",
      amount: cs.total,
      source: { type: "CHECKOUT", id: cs.id },
      reasonKey: "payment.card",
      from: cardAccount(userId),
      to: ORDERS_ACCOUNT,
    });
  }

  const at = iso();
  // Lock the calendars of every provider booked here, in id order, before any order row exists:
  // inserting an order takes a key-share lock on its provider, which a later lock could deadlock on.
  // NO KEY UPDATE serializes bookings per provider without conflicting with those key-share locks.
  const booked = [
    ...new Set(
      cart.lines
        .filter((l) => cs.selectedLineIds.includes(l.id) && l.kind === "SERVICE")
        .map((l) => l.providerId)
    ),
  ].sort();
  if (booked.length)
    await c.query("SELECT 1 FROM organizations WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE", [
      booked,
    ]);
  // A service bought for an event is booked for the event's start (ADR-027 rule 2).
  const starts = await eventStarts(
    c,
    userId,
    cs.selectedLineIds.flatMap((l) => (draftLines[l] ? [draftLines[l]] : []))
  );
  const orderIds: string[] = [];
  const orderByLine = new Map<string, string>();
  for (const g of cs.groups) {
    const lines = cart.lines.filter((l) => g.lineIds.includes(l.id));
    for (const l of lines) {
      // The stock rows are locked and were just checked, so this never goes below zero.
      await c.query("UPDATE inventory_levels SET available = available - $2 WHERE item_id = $1", [
        l.itemId,
        l.quantity,
      ]);
    }
    const titles = await c.query<{ id: string; title: string }>(
      "SELECT id, title FROM catalog_items WHERE id = ANY($1::uuid[])",
      [lines.map((l) => l.itemId)]
    );
    const title = new Map(titles.rows.map((r) => [r.id, r.title]));
    let order: Order = Order.parse({
      id: randomUUID(),
      checkoutId: cs.id,
      providerId: g.providerId,
      state: "CREATED",
      version: 1,
      lines: lines.map((l) => ({
        itemId: l.itemId,
        kind: l.kind,
        title: title.get(l.itemId) ?? l.itemId,
        quantity: l.quantity,
        unitPrice: l.priceSnapshot,
      })),
      total: g.subtotal,
      addressId: req.addressId,
      window: req.window,
      createdAt: at,
      history: [{ state: "CREATED", at, actor: "SYSTEM" }],
    });
    await insertOrder(c, userId, order, req.paymentMethod === "SIM_WALLET");
    const eventStart = new Map(
      lines.flatMap((l) => {
        const at = starts.get(draftLines[l.id] ?? "");
        return at ? [[l.itemId, at] as const] : [];
      })
    );
    await appendEvent(c, {
      topic: "order.created",
      aggregateType: "Order",
      aggregateId: order.id,
      payload: { providerId: order.providerId, state: order.state },
      correlationId,
    });
    const booked = await createBookings(c, order, userId, correlationId, (itemId) => eventStart.get(itemId));
    if (booked !== order) await saveOrder(c, (order = booked));
    orderIds.push(order.id);
    for (const l of lines) orderByLine.set(l.id, order.id);
  }
  const remaining = removeCommitted(cart, cs.selectedLineIds);
  await saveCart(c, userId, remaining);
  await saveDraftLines(
    c,
    userId,
    draftLines,
    remaining.lines.map((l) => l.id)
  );
  // Opens (or links to) the event workspace of each event draft just bought; the event row is the last lock.
  await openEventsFor(c, userId, cs.selectedLineIds, orderByLine, draftLines, correlationId);
  const done: CheckoutSession = {
    ...cs,
    state: cs.mode === "PARTIAL" && remaining.lines.length > 0 ? "PARTIALLY_COMPLETED" : "COMPLETED",
    committedLineIds: cs.selectedLineIds,
    retainedLineIds: remaining.lines.map((l) => l.id),
    orderIds,
  };
  await saveSession(c, done);
  await audit(c, { actorId: userId, command: "checkout.confirm", outcome: "OK", correlationId });
  await appendEvent(c, {
    topic: "checkout.updated",
    aggregateType: "CheckoutSession",
    aggregateId: done.id,
    payload: { state: done.state, orderIds },
    correlationId,
  });
  return done;
}

/* ---------- orders and bookings ---------- */

export interface OrderRow {
  id: string;
  user_id: string;
  checkout_id: string;
  provider_id: string;
  state: Order["state"];
  version: number;
  lines: Order["lines"];
  total_minor: number;
  currency: string;
  address_id: string;
  time_window: Order["window"];
  history: Order["history"];
  paid_by_wallet: boolean;
  created_at: Date;
}
export const ORDER_SQL = `SELECT id, user_id, checkout_id, provider_id, state, version, lines, total_minor, currency, address_id,
                          time_window, history, paid_by_wallet, created_at FROM orders`;
export const toOrder = (r: OrderRow): Order => ({
  id: r.id,
  checkoutId: r.checkout_id,
  providerId: r.provider_id,
  state: r.state,
  version: r.version,
  lines: r.lines,
  total: { currency: r.currency, minorUnits: r.total_minor },
  addressId: r.address_id,
  window: r.time_window,
  createdAt: r.created_at.toISOString(),
  history: r.history,
});

export async function insertOrder(c: Queryable, userId: string, o: Order, paidByWallet: boolean) {
  await c.query(
    `INSERT INTO orders (id, user_id, checkout_id, provider_id, state, version, lines, total_minor, currency,
                         address_id, time_window, history, paid_by_wallet, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      o.id,
      userId,
      o.checkoutId,
      o.providerId,
      o.state,
      o.version,
      JSON.stringify(o.lines),
      o.total.minorUnits,
      o.total.currency,
      o.addressId,
      JSON.stringify(o.window),
      JSON.stringify(o.history),
      paidByWallet,
      o.createdAt,
    ]
  );
}

export async function saveOrder(c: Queryable, o: Order) {
  await c.query("UPDATE orders SET state = $2, version = $3, history = $4 WHERE id = $1", [
    o.id,
    o.state,
    o.version,
    JSON.stringify(o.history),
  ]);
}

export interface BookingRow {
  id: string;
  order_id: string;
  provider_id: string;
  item_id: string;
  title: string;
  hours: number;
  starts_at: Date;
  ends_at: Date;
  state: Booking["state"];
  version: number;
  decline_reason: string | null;
  created_at: Date;
}
export const toBooking = (r: BookingRow): Booking => ({
  id: r.id,
  orderId: r.order_id,
  providerId: r.provider_id,
  itemId: r.item_id,
  title: r.title,
  hours: r.hours,
  start: r.starts_at.toISOString(),
  end: r.ends_at.toISOString(),
  state: r.state,
  version: r.version,
  ...(r.decline_reason ? { declineReason: r.decline_reason } : {}),
  createdAt: r.created_at.toISOString(),
});
export const BOOKING_SQL = `SELECT id, order_id, provider_id, item_id, title, hours, starts_at, ends_at, state, version,
                            decline_reason, created_at FROM bookings`;

/**
 * One booking per service line (docs/05 "Booking"). A provider that confirms automatically gets it
 * confirmed at once unless it clashes with confirmed work (invariant 3), and then the order is accepted.
 * confirmCheckout has already locked the provider's calendar, so two checkouts can't both take the same slot.
 */
/**
 * One `order.updated` event per step the order took since it had `before` history entries, so the
 * journal (notifications, the event timeline) sees every step, as the engine records them. `actor`
 * names who the journal credits when it is not the command's caller ("system" for an automatic step).
 */
export async function appendOrderSteps(
  c: Queryable,
  before: number,
  o: Order,
  correlationId: string,
  actor?: string
) {
  for (const h of o.history.slice(before))
    await appendEvent(c, {
      topic: "order.updated",
      aggregateType: "Order",
      aggregateId: o.id,
      payload: { state: h.state, by: h.actor, ...(actor ? { actor } : {}) },
      correlationId,
    });
}

export async function createBookings(
  c: Queryable,
  o: Order,
  customerId: string,
  correlationId: string,
  eventStartFor: (itemId: string) => string | undefined = () => undefined
): Promise<Order> {
  const services = o.lines.filter((l) => l.kind === "SERVICE");
  if (!services.length) return o;
  const windowStart =
    o.window.kind === "SCHEDULED" && o.window.start
      ? o.window.start
      : new Date(clock.nowMs() + 2 * HOUR).toISOString();
  const mode = await c.query<{ confirmation_mode: "AUTO" | "MANUAL" }>(
    "SELECT confirmation_mode FROM organizations WHERE id = $1",
    [o.providerId]
  );
  const calendar = (
    await c.query<BookingRow>(`${BOOKING_SQL} WHERE provider_id = $1`, [o.providerId])
  ).rows.map(toBooking);
  let order = o;
  for (const l of services) {
    const at = iso();
    const start = eventStartFor(l.itemId) ?? windowStart;
    const b: Booking = {
      id: randomUUID(),
      orderId: o.id,
      providerId: o.providerId,
      itemId: l.itemId,
      title: l.title,
      hours: l.quantity,
      start,
      end: new Date(Date.parse(start) + l.quantity * HOUR).toISOString(),
      state: "CONFIRMED",
      version: 2,
      createdAt: at,
    };
    const auto = mode.rows[0]?.confirmation_mode === "AUTO" && !findBookingConflict(b, calendar);
    b.state = auto ? "CONFIRMED" : "PENDING_ACCEPTANCE";
    calendar.push(b);
    await c.query(
      `INSERT INTO bookings (id, order_id, provider_id, item_id, title, hours, starts_at, ends_at, state, version, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        b.id,
        b.orderId,
        b.providerId,
        b.itemId,
        b.title,
        b.hours,
        b.start,
        b.end,
        b.state,
        b.version,
        b.createdAt,
      ]
    );
    // The customer's request; the engine journals it as theirs whoever approved the change behind it.
    await appendEvent(c, {
      topic: "booking.created",
      aggregateType: "Booking",
      aggregateId: b.id,
      payload: {
        type: auto ? "booking.confirmed" : "booking.pending",
        orderId: o.id,
        state: b.state,
        actor: customerId,
      },
      correlationId,
    });
    if (auto && order.state === "CREATED") order = transitionOrder(order, "ACCEPTED", "SYSTEM", at);
  }
  if (order !== o) await appendOrderSteps(c, o.history.length, order, correlationId, "system");
  return order;
}

export const newestFirst = (x: Order, y: Order) =>
  x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1;

export async function listOrders(db: Queryable, userId: string): Promise<Order[]> {
  const { rows } = await db.query<OrderRow>(`${ORDER_SQL} WHERE user_id = $1`, [userId]);
  return rows.map(toOrder).sort(newestFirst);
}

export async function loadOrder(c: Queryable, id: string, lock = false) {
  const { rows } = await c.query<OrderRow>(`${ORDER_SQL} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0];
}

/** A customer's own order; anyone else's is not found, so ids reveal nothing. */
async function ownOrder(c: Queryable, userId: string, id: string, lock = false) {
  const r = await loadOrder(c, id, lock);
  if (!r || r.user_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
  return r;
}

export const getOrder = async (db: Queryable, userId: string, id: string) =>
  toOrder(await ownOrder(db, userId, id));

export async function listOrderBookings(db: Queryable, userId: string, id: string): Promise<Booking[]> {
  await ownOrder(db, userId, id);
  const { rows } = await db.query<BookingRow>(`${BOOKING_SQL} WHERE order_id = $1 ORDER BY starts_at, id`, [
    id,
  ]);
  return rows.map(toBooking);
}

export const requestOrderCancel = (db: Database, userId: string, id: string, correlationId: string) =>
  db.tx(async (c) => {
    const o = toOrder(await ownOrder(c, userId, id, true));
    if (!canRequestCancel(o.state))
      throw new ApiError("INVALID_TRANSITION", "This order can no longer be cancelled", { state: o.state });
    const next = transitionOrder(o, "CANCEL_REQUESTED", "CUSTOMER", iso());
    await saveOrder(c, next);
    await audit(c, { actorId: userId, command: "order.requestCancel", outcome: "OK", correlationId });
    await appendOrderSteps(c, o.history.length, next, correlationId);
    return next;
  });

/** Provider side: a store's or professional's own orders, newest first (order.read). */
export async function listProviderOrders(db: Queryable, actor: Actor): Promise<Order[]> {
  authorize(actor, "order.read");
  const { rows } = await db.query<OrderRow>(`${ORDER_SQL} WHERE ($1::uuid IS NULL OR provider_id = $1)`, [
    actor.role === "DRIVER" ? null : actor.organizationId,
  ]);
  return rows.map(toOrder).sort(newestFirst);
}

/**
 * The provider decides a customer's cancellation request (ADR-025 §6). Approving cancels the bookings,
 * returns the stock and refunds the order; keeping it moves the order on to preparation.
 */
export const decideCancellation = (
  db: Database,
  actor: Actor,
  id: string,
  approve: boolean,
  expectedVersion: number | undefined,
  correlationId: string
) =>
  db.tx(async (c) => {
    const row = await loadOrder(c, id, true);
    if (!row) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
    const bookings = (
      await c.query<BookingRow>(`${BOOKING_SQL} WHERE order_id = $1 FOR UPDATE`, [id])
    ).rows.map(toBooking);
    // A service order belongs to whoever works its bookings: stores have no say in those.
    const action: OpsAction = bookings.length ? "booking.decide" : "order.accept";
    authorize(actor, action, row.provider_id);
    assertVersion(row.version, expectedVersion);
    let o = toOrder(row);
    const before = o.history.length;
    if (o.state !== "CANCEL_REQUESTED")
      throw new ApiError("INVALID_TRANSITION", "No cancellation is pending");
    const at = iso();
    if (approve) {
      // Item id order, the same order checkout locks stock rows in, so the two never deadlock.
      // A line reported short stays off the shelf: the store has none of it (its proposal expires below).
      const lines = await releasableLines(c, o.id, o.lines);
      const byItem = [...lines].sort((x, y) => (x.itemId < y.itemId ? -1 : x.itemId > y.itemId ? 1 : 0));
      for (const l of byItem)
        await c.query("UPDATE inventory_levels SET available = available + $2 WHERE item_id = $1", [
          l.itemId,
          l.quantity,
        ]);
      for (const b of bookings) {
        if (b.state === "CONFIRMED" || b.state === "PENDING_ACCEPTANCE")
          await c.query(
            "UPDATE bookings SET state = $2, version = version + 1, decline_reason = $3 WHERE id = $1",
            [
              b.id,
              b.state === "CONFIRMED" ? "CANCELLED" : "DECLINED",
              b.state === "CONFIRMED" ? null : "Cancelled by the customer",
            ]
          );
      }
      o = transitionOrder(o, "CANCELLED", "PROVIDER", at);
      await retirePendingSubstitution(c, o.id, correlationId);
      await refundOrder(
        c,
        { id: o.id, userId: row.user_id, total: o.total, paidByWallet: row.paid_by_wallet },
        "wallet.reason.order_cancelled"
      );
    } else {
      // Keeping the order means doing the work: a booking still waiting must be answered first.
      if (bookings.some((b) => b.state === "PENDING_ACCEPTANCE"))
        throw new ApiError("INVALID_TRANSITION", "Accept or decline the booking before keeping the order");
      o = transitionOrder(transitionOrder(o, "CANCEL_DENIED", "PROVIDER", at), "PREPARING", "PROVIDER", at);
    }
    await saveOrder(c, o);
    await audit(c, {
      actorId: actor.id,
      organizationId: actor.organizationId,
      command: "order.decideCancellation",
      outcome: "OK",
      correlationId,
    });
    await appendOrderSteps(c, before, o, correlationId);
    return o;
  });
