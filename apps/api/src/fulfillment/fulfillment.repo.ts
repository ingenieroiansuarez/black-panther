import { randomUUID } from "node:crypto";
import type {
  Actor,
  Assignment,
  Booking,
  Delivery,
  DeliveryEvidence,
  InventoryPosition,
  Order,
} from "@bp/contracts";
import {
  assertBookingTransition,
  assertDeliveryTransition,
  assertVersion,
  authorize,
  findBookingConflict,
  needsDelivery,
  orderPathForBookings,
  recipientCheckRequired,
  type OpsAction,
} from "@bp/domain";
import {
  BOOKING_SQL,
  loadOrder,
  toBooking,
  toOrder,
  type BookingRow,
  type OrderRow,
} from "../commerce/commerce.repo";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import { iso, moveOrder, releaseStock } from "./order-moves";
import { releasableLines } from "./pending-substitution";
import { blockOnSubstitution } from "./substitutions.repo";
import { clock } from "../platform/clock";

/*
 * Fulfillment (docs/06 "Partner", "Dispatch", "Driver", "Professional"; FLOW-001, FLOW-004): the store
 * accepts, prepares and hands over; dispatch offers the job to a driver; the driver picks up and
 * delivers or returns; the professional works the booking. Same rules as the simulator, from
 * @bp/domain. Locks are taken order first, then its bookings or delivery, so commands never deadlock.
 */

/** Every command writes one audit row and runs in one transaction. */
const command = <T>(
  db: Database,
  actor: Actor,
  name: string,
  correlationId: string,
  fn: (c: Queryable) => Promise<T>
) =>
  db.tx(async (c) => {
    const result = await fn(c);
    await audit(c, {
      actorId: actor.id,
      organizationId: actor.organizationId,
      command: name,
      outcome: "OK",
      correlationId,
    });
    return result;
  });

/* ---------- orders ---------- */

async function orderFor(c: Queryable, actor: Actor, id: string, action: OpsAction, expected?: number) {
  const row = await loadOrder(c, id, true);
  if (!row) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
  authorize(actor, action, row.provider_id);
  assertVersion(row.version, expected);
  return row;
}

const notAlready = (row: OrderRow, to: Order["state"]) => {
  if (row.state === to) throw new ApiError("INVALID_TRANSITION", `Order is already ${to}`);
};

export const acceptOrder = (db: Database, actor: Actor, id: string, v: number | undefined, cid: string) =>
  command(db, actor, "order.accept", cid, async (c) => {
    const row = await orderFor(c, actor, id, "order.accept", v);
    notAlready(row, "ACCEPTED");
    return toOrder(await moveOrder(c, row, ["ACCEPTED"], "PROVIDER", cid));
  });

export const rejectOrder = (
  db: Database,
  actor: Actor,
  id: string,
  reason: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "order.reject", cid, async (c) => {
    const row = await orderFor(c, actor, id, "order.accept", v);
    // Only a new order can be rejected; a repeat must not release its stock twice.
    if (row.state !== "CREATED")
      throw new ApiError("INVALID_TRANSITION", `Order cannot go from ${row.state} to REJECTED`);
    if (!reason.trim()) throw new ApiError("VALIDATION_FAILED", "A reason is required");
    await releaseStock(c, await releasableLines(c, row.id, row.lines));
    return toOrder(await moveOrder(c, row, ["REJECTED"], "PROVIDER", cid));
  });

export const startPreparing = (db: Database, actor: Actor, id: string, v: number | undefined, cid: string) =>
  command(db, actor, "order.prepare", cid, async (c) => {
    notAlready(await orderFor(c, actor, id, "order.prepare", v), "PREPARING");
    // The order waits while the customer still has to answer a substitution (REQ-SUB-01).
    const row = await blockOnSubstitution(c, id, cid);
    return toOrder(await moveOrder(c, row, ["PREPARING"], "PROVIDER", cid));
  });

/** Ready: products and rentals get a delivery for dispatch; anything else is handed over at once. */
export const markReady = (db: Database, actor: Actor, id: string, v: number | undefined, cid: string) =>
  command(db, actor, "order.ready", cid, async (c) => {
    notAlready(await orderFor(c, actor, id, "order.prepare", v), "READY");
    let row = await blockOnSubstitution(c, id, cid);
    row = await moveOrder(c, row, ["READY"], "PROVIDER", cid);
    if (!needsDelivery(row.lines))
      return toOrder(await moveOrder(c, row, ["FULFILLING", "FULFILLED"], "PROVIDER", cid));
    const ad = await c.query<{
      line1: string;
      city: string;
      postal_code: string;
      delivery_notes: string | null;
    }>("SELECT line1, city, postal_code, delivery_notes FROM addresses WHERE id = $1", [row.address_id]);
    const a = ad.rows[0]!;
    const at = iso();
    const d: Delivery = {
      id: randomUUID(),
      orderId: row.id,
      providerId: row.provider_id,
      state: "UNASSIGNED", // created, then straight into the dispatch queue
      version: 2,
      driverId: null,
      dropoff: {
        line1: a.line1,
        city: a.city,
        postalCode: a.postal_code,
        ...(a.delivery_notes !== null ? { deliveryNotes: a.delivery_notes } : {}),
      },
      itemCount: row.lines.reduce((n, l) => n + l.quantity, 0),
      assignments: [],
      evidence: [],
      createdAt: at,
      updatedAt: at,
    };
    await c.query(
      `INSERT INTO deliveries (id, order_id, provider_id, state, version, driver_id, dropoff, item_count, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9)`,
      [d.id, d.orderId, d.providerId, d.state, d.version, JSON.stringify(d.dropoff), d.itemCount, at, at]
    );
    await appendEvent(c, {
      topic: "delivery.created",
      aggregateType: "Delivery",
      aggregateId: d.id,
      payload: { orderId: d.orderId, state: d.state },
      correlationId: cid,
    });
    return toOrder(row);
  });

/* ---------- inventory ---------- */

export async function listInventory(db: Queryable, actor: Actor): Promise<InventoryPosition[]> {
  authorize(actor, "inventory.read");
  const { rows } = await db.query<{
    id: string;
    provider_id: string;
    title: string;
    available: number;
    version: number;
  }>(
    `SELECT c.id, c.provider_id, c.title, i.available, i.version
       FROM catalog_items c JOIN inventory_levels i ON i.item_id = c.id
      WHERE c.kind IN ('PRODUCT', 'RENTAL') AND ($1::uuid IS NULL OR c.provider_id = $1)
      ORDER BY c.id`,
    [actor.organizationId]
  );
  return rows.map((r) => ({
    itemId: r.id,
    providerId: r.provider_id,
    title: r.title,
    onHand: r.available,
    version: r.version,
  }));
}

/** A manual count. The version is the one the partner last saw, so a count never hides a sale. */
export const adjustInventory = (
  db: Database,
  actor: Actor,
  itemId: string,
  onHand: number,
  v: number,
  cid: string
) =>
  command(db, actor, "inventory.adjust", cid, async (c) => {
    const item = await c.query<{ provider_id: string; title: string }>(
      "SELECT provider_id, title FROM catalog_items WHERE id = $1",
      [itemId]
    );
    if (!item.rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Item not found");
    authorize(actor, "inventory.adjust", item.rows[0].provider_id);
    const level = await c.query<{ version: number }>(
      "SELECT version FROM inventory_levels WHERE item_id = $1 FOR UPDATE",
      [itemId]
    );
    if (!level.rows[0]) throw new ApiError("VALIDATION_FAILED", "This item has no tracked stock");
    if (!Number.isInteger(onHand) || onHand < 0 || onHand > 9999)
      throw new ApiError("VALIDATION_FAILED", "Stock must be 0 to 9999");
    assertVersion(level.rows[0].version, v);
    const r = await c.query<{ version: number }>(
      "UPDATE inventory_levels SET available = $2 WHERE item_id = $1 RETURNING version",
      [itemId, onHand]
    );
    await appendEvent(c, {
      topic: "inventory.adjusted",
      aggregateType: "Inventory",
      aggregateId: itemId,
      payload: { onHand },
      correlationId: cid,
    });
    return {
      itemId,
      providerId: item.rows[0].provider_id,
      title: item.rows[0].title,
      onHand,
      version: r.rows[0]!.version,
    };
  });

/* ---------- bookings ---------- */

export async function listBookings(db: Queryable, actor: Actor): Promise<Booking[]> {
  authorize(actor, "booking.read");
  const { rows } = await db.query<BookingRow>(
    `${BOOKING_SQL} WHERE ($1::uuid IS NULL OR provider_id = $1) ORDER BY starts_at, id`,
    [actor.organizationId]
  );
  return rows.map(toBooking);
}

/** Locks the booking's order, then the booking: the same order every order command uses. */
async function bookingFor(c: Queryable, actor: Actor, id: string, action: OpsAction, expected?: number) {
  const peek = await c.query<{ order_id: string }>("SELECT order_id FROM bookings WHERE id = $1", [id]);
  if (!peek.rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Booking not found");
  const order = (await loadOrder(c, peek.rows[0].order_id, true))!;
  const b = toBooking((await c.query<BookingRow>(`${BOOKING_SQL} WHERE id = $1 FOR UPDATE`, [id])).rows[0]!);
  authorize(actor, action, b.providerId);
  assertVersion(b.version, expected);
  return { b, order };
}

async function setBooking(
  c: Queryable,
  b: Booking,
  to: Booking["state"],
  cid: string,
  declineReason?: string
) {
  assertBookingTransition(b.state, to);
  const next: Booking = {
    ...b,
    state: to,
    version: b.version + 1,
    ...(declineReason !== undefined ? { declineReason } : {}),
  };
  await c.query("UPDATE bookings SET state = $2, version = $3, decline_reason = $4 WHERE id = $1", [
    b.id,
    next.state,
    next.version,
    next.declineReason ?? null,
  ]);
  await appendEvent(c, {
    topic: "booking.updated",
    aggregateType: "Booking",
    aggregateId: b.id,
    payload: { orderId: b.orderId, state: to },
    correlationId: cid,
  });
  return next;
}

/** Keeps the order in step with its bookings once every booking agrees (rule in @bp/domain). */
export async function syncOrder(
  c: Queryable,
  order: OrderRow,
  cid: string,
  by: "PROVIDER" | "SYSTEM" = "PROVIDER"
) {
  const states = (
    await c.query<{ state: Booking["state"] }>("SELECT state FROM bookings WHERE order_id = $1", [order.id])
  ).rows.map((r) => r.state);
  const plan = orderPathForBookings(order.state, states);
  if (!plan) return;
  if (plan.releaseStock) await releaseStock(c, await releasableLines(c, order.id, order.lines));
  await moveOrder(c, order, plan.path, by, cid);
}

/**
 * A booking still waiting for the professional when its start time arrives expires, and the order
 * follows its bookings (docs/05 "Booking"). One booking per transaction, order then booking locked, in
 * booking id order. Runs on a timer (main.ts), as the simulator does when its clock moves.
 */
export async function expireDueBookings(db: Database): Promise<number> {
  const due = await db.query<{ id: string; order_id: string }>(
    "SELECT id, order_id FROM bookings WHERE state = 'PENDING_ACCEPTANCE' AND starts_at <= $1 ORDER BY id",
    [clock.iso()]
  );
  let n = 0;
  for (const d of due.rows)
    await db.tx(async (c) => {
      const cid = `expiry-${randomUUID()}`;
      await loadOrder(c, d.order_id, true); // order before booking, as every booking command locks
      const row = (await c.query<BookingRow>(`${BOOKING_SQL} WHERE id = $1 FOR UPDATE`, [d.id])).rows[0]!;
      const b = toBooking(row);
      // Accepted, cancelled or moved meanwhile: nothing to expire.
      if (b.state !== "PENDING_ACCEPTANCE" || Date.parse(b.start) > clock.nowMs()) return;
      await setBooking(c, b, "EXPIRED", cid);
      await audit(c, { actorId: "system", command: "booking.expire", outcome: "OK", correlationId: cid });
      await syncOrder(c, (await loadOrder(c, d.order_id, true))!, cid, "SYSTEM");
      n++;
    });
  return n;
}

export const acceptBooking = (db: Database, actor: Actor, id: string, v: number | undefined, cid: string) =>
  command(db, actor, "booking.accept", cid, async (c) => {
    const { b, order } = await bookingFor(c, actor, id, "booking.decide", v);
    // The provider's calendar, locked the way checkout locks it, so two confirmations can't overlap.
    await c.query("SELECT 1 FROM organizations WHERE id = $1 FOR NO KEY UPDATE", [b.providerId]);
    const calendar = (
      await c.query<BookingRow>(`${BOOKING_SQL} WHERE provider_id = $1`, [b.providerId])
    ).rows.map(toBooking);
    const clash = findBookingConflict({ ...b, state: "CONFIRMED" }, calendar);
    if (clash)
      throw new ApiError("BOOKING_CONFLICT", "Overlaps another confirmed booking", {
        conflictingBookingId: clash.id,
      });
    const next = await setBooking(c, b, "CONFIRMED", cid);
    await syncOrder(c, order, cid);
    return next;
  });

export const declineBooking = (
  db: Database,
  actor: Actor,
  id: string,
  reason: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "booking.decline", cid, async (c) => {
    const { b, order } = await bookingFor(c, actor, id, "booking.decide", v);
    if (!reason.trim()) throw new ApiError("VALIDATION_FAILED", "A reason is required");
    const next = await setBooking(c, b, "DECLINED", cid, reason.slice(0, 280));
    await syncOrder(c, order, cid);
    return next;
  });

const STEP = { "check-in": "CHECKED_IN", start: "IN_PROGRESS", complete: "COMPLETED" } as const;

/** The professional's day: arrive, start, finish. Each step moves the order with it. */
export const workBooking = (
  db: Database,
  actor: Actor,
  id: string,
  step: keyof typeof STEP,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, `booking.${step}`, cid, async (c) => {
    const { b, order } = await bookingFor(c, actor, id, "booking.work", v);
    if (step === "check-in" && order.state === "CANCEL_REQUESTED")
      throw new ApiError("INVALID_TRANSITION", "The customer asked to cancel. Decide that first");
    const next = await setBooking(c, b, STEP[step], cid);
    await syncOrder(c, order, cid);
    return next;
  });

/* ---------- deliveries and drivers ---------- */

interface DeliveryRow {
  id: string;
  order_id: string;
  provider_id: string;
  state: Delivery["state"];
  version: number;
  driver_id: string | null;
  dropoff: Delivery["dropoff"];
  item_count: number;
  assignments: Assignment[];
  evidence: DeliveryEvidence[];
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
}
const DELIVERY_SQL = `SELECT id, order_id, provider_id, state, version, driver_id, dropoff, item_count, assignments,
                             evidence, failure_reason, created_at, updated_at FROM deliveries`;
const toDelivery = (r: DeliveryRow): Delivery => ({
  id: r.id,
  orderId: r.order_id,
  providerId: r.provider_id,
  state: r.state,
  version: r.version,
  driverId: r.driver_id,
  dropoff: r.dropoff,
  itemCount: r.item_count,
  assignments: r.assignments,
  evidence: r.evidence,
  ...(r.failure_reason !== null ? { failureReason: r.failure_reason } : {}),
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

const pendingOffer = (d: Delivery) => {
  const last = d.assignments[d.assignments.length - 1];
  return last?.status === "OFFERED" ? last : undefined;
};

export async function listDeliveries(db: Queryable, actor: Actor): Promise<Delivery[]> {
  authorize(actor, "delivery.read");
  const all = (await db.query<DeliveryRow>(DELIVERY_SQL)).rows.map(toDelivery);
  const sorted = all.sort((x, y) =>
    x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1
  );
  if (actor.role === "DRIVER")
    return sorted.filter((d) => d.driverId === actor.id || pendingOffer(d)?.driverId === actor.id);
  return actor.organizationId ? sorted.filter((d) => d.providerId === actor.organizationId) : sorted;
}

export interface DriverStatus {
  actor: Actor;
  online: boolean;
  activeDeliveryId: string | null;
}

async function driverStatus(c: Queryable, driver: Actor): Promise<DriverStatus> {
  const online = await c.query<{ online: boolean }>(
    "SELECT online FROM driver_availability WHERE user_id = $1",
    [driver.id]
  );
  const active = await c.query<{ id: string }>(
    `SELECT id FROM deliveries WHERE driver_id = $1 AND state NOT IN ('DELIVERED', 'RETURNED', 'UNASSIGNED')
      ORDER BY position LIMIT 1`,
    [driver.id]
  );
  return {
    actor: driver,
    online: online.rows[0]?.online ?? false,
    activeDeliveryId: active.rows[0]?.id ?? null,
  };
}

async function drivers(c: Queryable): Promise<Actor[]> {
  const { rows } = await c.query<{ id: string; display_name: string }>(
    `SELECT u.id, u.display_name FROM users u JOIN memberships m ON m.user_id = u.id
      WHERE m.role = 'DRIVER' ORDER BY u.id`
  );
  return rows.map((r) => ({ id: r.id, name: r.display_name, role: "DRIVER", organizationId: null }));
}

export const listDrivers = (db: Database, actor: Actor) =>
  db.tx(async (c) => {
    authorize(actor, "delivery.assign");
    return Promise.all((await drivers(c)).map((d) => driverStatus(c, d)));
  });

export const myStatus = (db: Database, actor: Actor) =>
  db.tx(async (c) => {
    authorize(actor, "driver.availability");
    return driverStatus(c, actor);
  });

export const setAvailability = (db: Database, actor: Actor, online: boolean, cid: string) =>
  command(db, actor, online ? "driver.online" : "driver.offline", cid, async (c) => {
    authorize(actor, "driver.availability");
    await c.query(
      `INSERT INTO driver_availability (user_id, online) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET online = EXCLUDED.online`,
      [actor.id, online]
    );
    return driverStatus(c, actor);
  });

async function loadDelivery(c: Queryable, id: string) {
  const r = (await c.query<DeliveryRow>(`${DELIVERY_SQL} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!r) throw new ApiError("RESOURCE_NOT_FOUND", "Delivery not found");
  return toDelivery(r);
}

/** Locks the delivery's order first, then the delivery (the order every command takes them in). */
async function lockDelivery(c: Queryable, id: string) {
  const peek = await c.query<{ order_id: string }>("SELECT order_id FROM deliveries WHERE id = $1", [id]);
  if (!peek.rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Delivery not found");
  const order = (await loadOrder(c, peek.rows[0].order_id, true))!;
  return { d: await loadDelivery(c, id), order };
}

async function deliveryFor(c: Queryable, actor: Actor, id: string, action: OpsAction, expected?: number) {
  const { d, order } = await lockDelivery(c, id);
  authorize(actor, action, d.providerId);
  if (actor.role === "DRIVER" && action === "delivery.work" && d.driverId !== actor.id)
    throw new ApiError("FORBIDDEN_SCOPE", "This delivery is not assigned to you");
  assertVersion(d.version, expected);
  return { d, order };
}

async function saveDelivery(c: Queryable, next: Delivery, cid: string, type?: string) {
  await c.query(
    `UPDATE deliveries SET state = $2, version = $3, driver_id = $4, assignments = $5, evidence = $6,
                           failure_reason = $7, updated_at = $8 WHERE id = $1`,
    [
      next.id,
      next.state,
      next.version,
      next.driverId,
      JSON.stringify(next.assignments),
      JSON.stringify(next.evidence),
      next.failureReason ?? null,
      next.updatedAt,
    ]
  );
  await appendEvent(c, {
    topic: "delivery.updated",
    aggregateType: "Delivery",
    aggregateId: next.id,
    payload: { ...(type ? { type } : {}), orderId: next.orderId, state: next.state },
    correlationId: cid,
  });
  return next;
}

/** A state change, or (without `to`) a change that keeps the state, such as a new offer. */
const changeDelivery = (
  c: Queryable,
  d: Delivery,
  to: Delivery["state"] | null,
  extra: Partial<Delivery>,
  cid: string,
  /** The journal's name for a change that keeps the state (an offer, a declined offer). */
  type?: string
) => {
  if (to) assertDeliveryTransition(d.state, to);
  return saveDelivery(
    c,
    { ...d, ...extra, state: to ?? d.state, version: d.version + 1, updatedAt: iso() },
    cid,
    type
  );
};

/** Dispatch offers the job to an online driver; on an assigned job this is a reassignment. */
export const offerDelivery = (
  db: Database,
  actor: Actor,
  id: string,
  driverId: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "delivery.offer", cid, async (c) => {
    const { d } = await deliveryFor(c, actor, id, "delivery.assign", v);
    if (!(await drivers(c)).some((x) => x.id === driverId))
      throw new ApiError("VALIDATION_FAILED", "Not a driver");
    const online = await c.query<{ online: boolean }>(
      "SELECT online FROM driver_availability WHERE user_id = $1",
      [driverId]
    );
    if (!online.rows[0]?.online) throw new ApiError("VALIDATION_FAILED", "Driver is offline", { driverId });
    if (d.state !== "UNASSIGNED" && d.state !== "ASSIGNED")
      throw new ApiError("INVALID_TRANSITION", "Only deliveries not yet picked up can be (re)assigned", {
        allowedActions: [],
      });
    if (pendingOffer(d)?.driverId === driverId)
      throw new ApiError("VALIDATION_FAILED", "Already offered to this driver");
    // Reassignment never overwrites history: the previous assignment is revoked, a new revision appended.
    const assignments: Assignment[] = d.assignments.map((x) =>
      x.status === "OFFERED" || (x.status === "ACCEPTED" && x.driverId === d.driverId)
        ? { ...x, status: "REVOKED" }
        : x
    );
    assignments.push({
      id: randomUUID(),
      driverId,
      revision: d.assignments.length + 1,
      status: "OFFERED",
      at: iso(),
      byActorId: actor.id,
    });
    return d.state === "ASSIGNED"
      ? changeDelivery(c, d, "UNASSIGNED", { driverId: null, assignments }, cid)
      : changeDelivery(c, d, null, { assignments }, cid, "delivery.offered");
  });

/** The driver answers the offer made to them. */
export const answerOffer = (
  db: Database,
  actor: Actor,
  id: string,
  accept: boolean,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, accept ? "delivery.accept_offer" : "delivery.decline_offer", cid, async (c) => {
    authorize(actor, "delivery.work");
    const { d } = await lockDelivery(c, id);
    assertVersion(d.version, v);
    const offer = pendingOffer(d);
    if (offer?.driverId !== actor.id)
      throw new ApiError("FORBIDDEN_SCOPE", "This offer is not yours or was withdrawn");
    const assignments: Assignment[] = d.assignments.map((x) =>
      x === offer ? { ...x, status: accept ? "ACCEPTED" : "DECLINED", at: iso() } : x
    );
    return accept
      ? changeDelivery(c, d, "ASSIGNED", { driverId: actor.id, assignments }, cid)
      : changeDelivery(c, d, null, { assignments }, cid, "delivery.offer_declined");
  });

const SIMPLE = {
  "arrive-pickup": "AT_PICKUP",
  depart: "IN_TRANSIT",
  "arrive-dropoff": "AT_DROPOFF",
  return: "RETURNING",
} as const;

/** A driver step that only moves the delivery on. */
export const driveStep = (
  db: Database,
  actor: Actor,
  id: string,
  step: keyof typeof SIMPLE,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, `delivery.${step}`, cid, async (c) => {
    const { d } = await deliveryFor(c, actor, id, "delivery.work", v);
    return changeDelivery(c, d, SIMPLE[step], {}, cid);
  });

export const confirmPickup = (
  db: Database,
  actor: Actor,
  id: string,
  note: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "delivery.pickup", cid, async (c) => {
    const { d, order } = await deliveryFor(c, actor, id, "delivery.work", v);
    if (!note.trim()) throw new ApiError("VALIDATION_FAILED", "A pickup check note is required");
    const next = await changeDelivery(
      c,
      d,
      "PICKED_UP",
      { evidence: [...d.evidence, { kind: "PICKUP", note: note.slice(0, 280), at: iso() }] },
      cid
    );
    await moveOrder(c, order, ["FULFILLING"], "SYSTEM", cid);
    return next;
  });

/** Drop-off goes through the simulated recipient check; a failed check cannot complete. */
export const completeDelivery = (
  db: Database,
  actor: Actor,
  id: string,
  verification: NonNullable<DeliveryEvidence["verification"]>,
  note: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "delivery.complete", cid, async (c) => {
    const { d, order } = await deliveryFor(c, actor, id, "delivery.work", v);
    const required = recipientCheckRequired(order.lines);
    if (required && verification === "NOT_REQUIRED")
      throw new ApiError("VALIDATION_FAILED", "This delivery needs the recipient check");
    const result = required ? verification : "NOT_REQUIRED";
    const evidence: DeliveryEvidence[] = [
      ...d.evidence,
      { kind: "DROPOFF", note: note.slice(0, 280), verification: result, at: iso() },
    ];
    if (result === "SIM_FAILED")
      return changeDelivery(
        c,
        d,
        "DELIVERY_FAILED",
        { evidence, failureReason: "Recipient check failed (simulated)" },
        cid
      );
    const next = await changeDelivery(c, d, "DELIVERED", { evidence }, cid);
    await moveOrder(c, order, ["FULFILLED"], "SYSTEM", cid);
    return next;
  });

export const reportException = (
  db: Database,
  actor: Actor,
  id: string,
  reason: string,
  v: number | undefined,
  cid: string
) =>
  command(db, actor, "delivery.exception", cid, async (c) => {
    const { d } = await deliveryFor(c, actor, id, "delivery.work", v);
    if (!reason.trim()) throw new ApiError("VALIDATION_FAILED", "A reason is required");
    return changeDelivery(
      c,
      d,
      "DELIVERY_FAILED",
      {
        failureReason: reason.slice(0, 280),
        evidence: [...d.evidence, { kind: "EXCEPTION", note: reason.slice(0, 280), at: iso() }],
      },
      cid
    );
  });

/** Returned goods go back on the shelf; the order ends as a failed fulfillment and is refunded. */
export const confirmReturned = (db: Database, actor: Actor, id: string, v: number | undefined, cid: string) =>
  command(db, actor, "delivery.returned", cid, async (c) => {
    const { d, order } = await deliveryFor(c, actor, id, "delivery.work", v);
    const next = await changeDelivery(c, d, "RETURNED", {}, cid);
    await releaseStock(c, order.lines);
    if (order.state === "FULFILLING") await moveOrder(c, order, ["FULFILLMENT_FAILED"], "SYSTEM", cid);
    return next;
  });
