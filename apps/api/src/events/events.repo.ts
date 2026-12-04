import { randomUUID } from "node:crypto";
import { ESTIMATOR_REFS, PACKAGE_TEMPLATES } from "@bp/api-client";
import {
  type Actor,
  type Booking,
  type Cart,
  EventDraft,
  EventMessage,
  type EventRecord,
  type EventState,
  type Order,
} from "@bp/contracts";
import {
  addLine,
  assertEventTransition,
  authorize,
  draftCartConflicts,
  estimateEventNeeds,
  isConfirmable,
  LA,
  MAX_QTY,
  missingFields,
  parseEventPrompt,
  planEventCancellation,
  quoteEvent,
} from "@bp/domain";
import { findItem } from "../catalog/catalog.repo";
import {
  BOOKING_SQL,
  loadCart,
  ORDER_SQL,
  saveCart,
  toBooking,
  type BookingRow,
  type OrderRow,
} from "../commerce/commerce.repo";
import type { Database, Queryable } from "../db/database";
import { moveOrder, releaseStock } from "../fulfillment/order-moves";
import { releasableLines } from "../fulfillment/pending-substitution";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import {
  catalogFor,
  EVENT_SQL,
  loadDraft,
  loadDraftLines,
  saveDraftLines,
  toEvent,
  type EventRow,
} from "./open-events";
import { lockReviewing, sameReviewing, withdrawReviewing } from "./revisions.repo";
import { clock } from "../platform/clock";

/*
 * Private events (docs/06 "Events"; FLOW-002; ADR-027 rule 1). Drafts, the event workspace with its
 * checklist and chat, and the events team's moves. The rules are the simulator's, from @bp/domain;
 * this module adds storage, ownership and row locks. Revisions arrive in M6.5b.
 *
 * Lock order: orders, then their bookings, then stock rows, then the event row last (checkout takes
 * the cart and stock first and opens or links the event at its end).
 */

const iso = () => clock.iso();

/* ---------- drafts ---------- */

async function draftOrFail(c: Queryable, userId: string, id: string, lock = false) {
  const d = await loadDraft(c, userId, id, lock);
  if (!d) throw new ApiError("RESOURCE_NOT_FOUND", "Draft not found");
  return d;
}

async function insertDraft(c: Queryable, userId: string, d: EventDraft) {
  await c.query("INSERT INTO event_drafts (id, user_id, draft) VALUES ($1, $2, $3)", [
    d.id,
    userId,
    JSON.stringify(d),
  ]);
}

/**
 * Drafted drinks follow the shelf: a sold-out or hidden bottle is swapped for a similar one in stock,
 * so a package or AI draft never proposes what checkout would refuse (the simulator's `onTheShelf`).
 */
async function onTheShelf(c: Queryable, est: { items: EventDraft["items"]; assumptions: string[] }) {
  let swapped = false;
  const items: EventDraft["items"] = [];
  for (const it of est.items) {
    const enough = async (id: string) => {
      const have = (await findItem(c, id))?.item.available;
      return have === undefined ? false : have === null || have >= it.quantity;
    };
    if (it.kind !== "PRODUCT" || (await enough(it.referenceId))) {
      items.push(it);
      continue;
    }
    const similar = (
      await c.query<{ similar_item_id: string }>(
        "SELECT similar_item_id FROM catalog_similar_items WHERE item_id = $1 ORDER BY rank",
        [it.referenceId]
      )
    ).rows.map((r) => r.similar_item_id);
    let alt: string | undefined;
    for (const id of similar)
      if (await enough(id)) {
        alt = id;
        break;
      }
    if (alt) swapped = true;
    items.push(alt ? { ...it, referenceId: alt } : it);
  }
  return { items, assumptions: swapped ? [...est.assumptions, "estimate.swappedForStock"] : est.assumptions };
}

export const newEventDraft = (db: Database, userId: string, input: { packageId?: string; locale?: string }) =>
  db.tx(async (c) => {
    const tpl = input.packageId ? PACKAGE_TEMPLATES[input.packageId] : undefined;
    if (input.packageId && !tpl) throw new ApiError("RESOURCE_NOT_FOUND", "Package not found");
    const est = await onTheShelf(
      c,
      tpl
        ? estimateEventNeeds(tpl.guestCount, tpl.durationHours, ESTIMATOR_REFS, { dj: tpl.dj })
        : { items: [], assumptions: [] }
    );
    const d: EventDraft = {
      id: randomUUID(),
      schemaVersion: 1,
      title: tpl?.title ?? "",
      locale: input.locale ?? "en",
      timeZone: LA,
      durationHours: tpl?.durationHours ?? 4,
      ...(tpl ? { guestCount: tpl.guestCount } : {}),
      ...(tpl?.venue ? { venue: tpl.venue } : {}),
      items: est.items,
      assumptions: est.assumptions,
      missingFields: [],
      source: "WIZARD",
    };
    d.missingFields = missingFields(d);
    await insertDraft(c, userId, d);
    return d;
  });

/** Panther AI's rule-based stand-in reads the prompt; what it can't find stays in missingFields. */
export const draftEventFromPrompt = (db: Database, userId: string, prompt: string, locale: string) =>
  db.tx(async (c) => {
    if (!prompt.trim()) throw new ApiError("VALIDATION_FAILED", "Prompt is empty");
    const p = parseEventPrompt(prompt.slice(0, 500), clock.now());
    const est = await onTheShelf(
      c,
      p.guestCount
        ? estimateEventNeeds(p.guestCount, 4, ESTIMATOR_REFS, { dj: p.wantsDj })
        : { items: [], assumptions: [] }
    );
    const d = EventDraft.parse({
      id: randomUUID(),
      schemaVersion: 1,
      title: p.theme ? `${p.theme}${p.venue ? ` · ${p.venue}` : ""}` : "",
      locale,
      dateTime: p.dateTime,
      timeZone: LA,
      durationHours: 4,
      guestCount: p.guestCount,
      venue: p.venue,
      theme: p.theme,
      items: est.items,
      assumptions: [...est.assumptions, "estimate.duration4h", ...(p.dateTime ? ["estimate.start8pm"] : [])],
      missingFields: [],
      source: "AI",
    });
    d.missingFields = missingFields(d);
    await insertDraft(c, userId, d);
    return d;
  });

export const getEventDraft = (db: Database, userId: string, id: string) =>
  db.tx((c) => draftOrFail(c, userId, id));

/** The wizard saves the whole draft; missing fields are always recomputed here, never trusted. */
export const saveEventDraft = (db: Database, userId: string, id: string, draft: EventDraft) =>
  db.tx(async (c) => {
    if (draft.id.toLowerCase() !== id)
      throw new ApiError("VALIDATION_FAILED", "The draft id does not match the address", { fields: ["id"] });
    await draftOrFail(c, userId, id, true);
    const d = EventDraft.parse({ ...draft, id, missingFields: missingFields(draft) });
    await c.query("UPDATE event_drafts SET draft = $2, updated_at = now() WHERE id = $1", [
      id,
      JSON.stringify(d),
    ]);
    return d;
  });

/** Draft items whose quantity, merged with the same item already in the cart, exceeds MAX_QTY. */
function overCartLimit(cart: Cart, items: EventDraft["items"]): string[] {
  const wanted = new Map<string, number>();
  for (const it of items) wanted.set(it.referenceId, (wanted.get(it.referenceId) ?? 0) + it.quantity);
  return [...wanted]
    .filter(([ref, q]) => q + (cart.lines.find((l) => l.itemId === ref)?.quantity ?? 0) > MAX_QTY)
    .map(([ref]) => ref);
}

/** The quote is recomputed from live catalog prices, never from the draft (docs/11 trust boundaries). */
export const quoteEventDraft = (db: Database, userId: string, id: string) =>
  db.tx(async (c) => {
    const d = await draftOrFail(c, userId, id);
    const q = quoteEvent(
      d.items,
      await catalogFor(
        c,
        d.items.map((i) => i.referenceId)
      )
    );
    if (q.unknown.length)
      throw new ApiError("VALIDATION_FAILED", "Draft references unknown catalog items", {
        unknown: q.unknown,
      });
    const overLimit = overCartLimit(await loadCart(c, userId), d.items);
    return {
      draftId: id,
      lines: q.lines,
      total: q.total,
      missingFields: missingFields(d),
      overLimit,
      confirmable: isConfirmable(d) && overLimit.length === 0,
    };
  });

/** Puts a complete draft's items in the cart, remembering which lines came from it (for checkout). */
export const addEventDraftToCart = (db: Database, userId: string, id: string) =>
  db.tx(async (c) => {
    let cart = await loadCart(c, userId, true);
    const d = await draftOrFail(c, userId, id);
    if (!isConfirmable(d))
      throw new ApiError("VALIDATION_FAILED", "Complete the event details first", {
        missingFields: missingFields(d),
      });
    const overLimit = overCartLimit(cart, d.items);
    // Never silently cap: the cart must hold exactly what the customer saw in the quote.
    if (overLimit.length)
      throw new ApiError("VALIDATION_FAILED", `Quantity above ${MAX_QTY} per cart line`, { overLimit });
    const links = await loadDraftLines(c, userId);
    const inCart = draftCartConflicts(
      cart,
      d.items.map((i) => i.referenceId),
      (l) => links[l],
      d.id
    );
    // Merging would blur which event (if any) the line belongs to; check those out or remove them first.
    if (inCart.length)
      throw new ApiError("VALIDATION_FAILED", "Some of these items are already in your cart", { inCart });
    for (const it of d.items) {
      const found = await findItem(c, it.referenceId);
      if (!found) throw new ApiError("VALIDATION_FAILED", "Unknown item in draft");
      cart = addLine(cart, found.item, it.quantity, randomUUID);
      const line = cart.lines.find((l) => l.itemId === it.referenceId);
      if (line) links[line.id] = d.id;
    }
    await saveCart(c, userId, cart);
    await saveDraftLines(
      c,
      userId,
      links,
      cart.lines.map((l) => l.id)
    );
    return cart;
  });

/* ---------- the customer's event workspace ---------- */

const newestFirst = (x: EventRecord, y: EventRecord) =>
  x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1;

/** The organizer's own event; anyone else's is not found, so ids reveal nothing. */
async function ownEvent(c: Queryable, userId: string, id: string, lock = false) {
  const { rows } = await c.query<EventRow>(`${EVENT_SQL} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  if (!rows[0] || rows[0].owner_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Event not found");
  return rows[0];
}

export async function listEvents(db: Queryable, userId: string): Promise<EventRecord[]> {
  const { rows } = await db.query<EventRow>(`${EVENT_SQL} WHERE owner_id = $1`, [userId]);
  return rows.map(toEvent).sort(newestFirst);
}

export const getEvent = async (db: Queryable, userId: string, id: string) =>
  toEvent(await ownEvent(db, userId, id));

/** Checklist ticks leave the event version alone, so they never conflict with a revision. */
export const setEventTask = (
  db: Database,
  userId: string,
  eventId: string,
  taskId: string,
  done: boolean,
  correlationId: string
) =>
  db.tx(async (c) => {
    const row = await ownEvent(c, userId, eventId, true);
    if (!row.tasks.some((t) => t.id === taskId)) throw new ApiError("RESOURCE_NOT_FOUND", "Task not found");
    const at = iso();
    const tasks = row.tasks.map((t) => {
      if (t.id !== taskId) return t;
      const rest = { id: t.id, key: t.key };
      return done ? { ...rest, done: true, doneAt: at } : { ...rest, done: false };
    });
    await c.query("UPDATE events SET tasks = $2, updated_at = $3 WHERE id = $1", [
      eventId,
      JSON.stringify(tasks),
      at,
    ]);
    await audit(c, { actorId: userId, command: "event.setTask", outcome: "OK", correlationId });
    await appendEvent(c, {
      topic: done ? "event.task_done" : "event.task_reopened",
      aggregateType: "Event",
      aggregateId: eventId,
      payload: { taskId },
      correlationId,
    });
    return toEvent({ ...row, tasks, updated_at: new Date(at) });
  });

/* ---------- chat ---------- */

interface MessageRow {
  id: string;
  event_id: string;
  author: EventMessage["author"];
  author_id: string;
  body: string;
  at: Date;
}
const toMessage = (r: MessageRow): EventMessage => ({
  id: r.id,
  eventId: r.event_id,
  author: r.author,
  authorId: r.author_id,
  body: r.body,
  at: r.at.toISOString(),
});

async function messagesOf(c: Queryable, eventId: string) {
  const { rows } = await c.query<MessageRow>(
    "SELECT id, event_id, author, author_id, body, at FROM event_messages WHERE event_id = $1 ORDER BY position",
    [eventId]
  );
  return rows.map(toMessage);
}

/** Caller holds the event's row lock. The journal keeps who wrote and when, never the text (docs/12). */
async function postMessage(
  c: Queryable,
  authorId: string,
  e: EventRow,
  author: EventMessage["author"],
  body: string,
  correlationId: string,
  organizationId: string | null = null
) {
  const text = body.trim();
  if (!text) throw new ApiError("VALIDATION_FAILED", "Write a message first");
  if (text.length > 1000) throw new ApiError("VALIDATION_FAILED", "Messages are limited to 1000 characters");
  if (e.state === "COMPLETED" || e.state === "CANCELLED")
    throw new ApiError("INVALID_TRANSITION", `A ${e.state} event's chat is closed`, { allowedActions: [] });
  const m = EventMessage.parse({ id: randomUUID(), eventId: e.id, author, authorId, body: text, at: iso() });
  await c.query(
    "INSERT INTO event_messages (id, event_id, author, author_id, body, at) VALUES ($1, $2, $3, $4, $5, $6)",
    [m.id, m.eventId, m.author, m.authorId, m.body, m.at]
  );
  await audit(c, {
    actorId: authorId,
    organizationId,
    command: "event.postMessage",
    outcome: "OK",
    correlationId,
  });
  await appendEvent(c, {
    topic: "event.message_posted",
    aggregateType: "Event",
    aggregateId: e.id,
    payload: { author },
    correlationId,
  });
  return m;
}

export async function listMyEventMessages(db: Queryable, userId: string, eventId: string) {
  await ownEvent(db, userId, eventId);
  return messagesOf(db, eventId);
}

export const postMyEventMessage = (
  db: Database,
  userId: string,
  eventId: string,
  body: string,
  cid: string
) =>
  db.tx(async (c) =>
    postMessage(c, userId, await ownEvent(c, userId, eventId, true), "ORGANIZER", body, cid)
  );

/* ---------- the events team (ops) ---------- */

async function eventOrFail(c: Queryable, id: string, lock = false) {
  const { rows } = await c.query<EventRow>(`${EVENT_SQL} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  if (!rows[0]) throw new ApiError("RESOURCE_NOT_FOUND", "Event not found");
  return rows[0];
}

/** Every event for the events team; a provider sees the events it has an order on (event.read). */
export async function listOpsEvents(db: Queryable, actor: Actor): Promise<EventRecord[]> {
  authorize(actor, "event.read");
  const { rows } = await db.query<EventRow>(
    `${EVENT_SQL} e WHERE $1::uuid IS NULL
        OR EXISTS (SELECT 1 FROM orders o WHERE o.id = ANY(e.order_ids) AND o.provider_id = $1)`,
    [actor.organizationId]
  );
  return rows.map(toEvent).sort(newestFirst);
}

/** The organizer's chat is with the events team; providers see the event, not the conversation. */
export async function listOpsEventMessages(db: Queryable, actor: Actor, eventId: string) {
  authorize(actor, "event.read");
  if (actor.organizationId)
    throw new ApiError("FORBIDDEN_SCOPE", "Providers cannot read the organizer's chat");
  await eventOrFail(db, eventId);
  return messagesOf(db, eventId);
}

export const postOpsEventMessage = (db: Database, actor: Actor, eventId: string, body: string, cid: string) =>
  db.tx(async (c) => {
    authorize(actor, "event.operate");
    return postMessage(
      c,
      actor.id,
      await eventOrFail(c, eventId, true),
      "TEAM",
      body,
      cid,
      actor.organizationId
    );
  });

/** Forward steps and hold (event.operate). Cancelling has consequences for every order: see cancelEvent. */
export const advanceEvent = (db: Database, actor: Actor, id: string, to: EventState, correlationId: string) =>
  db.tx(async (c) => {
    authorize(actor, "event.operate");
    // Revisions still in review on a finished event can no longer apply. They are locked before the
    // event row, as every revision command does.
    const reviewing = to === "COMPLETED" ? await lockReviewing(c, id) : [];
    const row = await eventOrFail(c, id, true);
    if (to === "CANCELLED") throw new ApiError("VALIDATION_FAILED", "Use cancelEvent to cancel an event");
    assertEventTransition(row.state, to);
    if (to === "COMPLETED") await sameReviewing(c, id, reviewing);
    const at = iso();
    await c.query("UPDATE events SET state = $2, updated_at = $3 WHERE id = $1", [id, to, at]);
    await audit(c, {
      actorId: actor.id,
      organizationId: actor.organizationId,
      command: "event.advance",
      outcome: "OK",
      correlationId,
    });
    await appendEvent(c, {
      topic: `event.${to.toLowerCase()}`,
      aggregateType: "Event",
      aggregateId: id,
      payload: { state: to },
      correlationId,
    });
    // Journaled after the event's own move, as the engine does.
    await withdrawReviewing(c, reviewing, correlationId);
    return toEvent({ ...row, state: to, updated_at: new Date(at) });
  });

const OPEN_BOOKINGS: Booking["state"][] = ["REQUESTED", "PENDING_ACCEPTANCE", "CONFIRMED"];

/**
 * Cancels the event (ADR-027 rule 1): every order still open is cancelled and refunded, its open
 * bookings are cancelled and its stock goes back on the shelf. All or nothing: if an order is already
 * on its way or a professional has started, nothing changes and the blocking orders are named.
 */
export const cancelEvent = (db: Database, actor: Actor, id: string, reason: string, correlationId: string) =>
  db.tx(async (c) => {
    authorize(actor, "event.operate");
    const seen = await eventOrFail(c, id);
    const why = reason.trim().slice(0, 280);
    if (!why) throw new ApiError("VALIDATION_FAILED", "A reason is required");
    assertEventTransition(seen.state, "CANCELLED");
    // Revisions in review first: they can no longer apply once the event is cancelled.
    const reviewing = await lockReviewing(c, id);

    // Orders in id order, then their bookings: the lock order every order command uses.
    const orderIds = [...seen.order_ids].sort();
    const orders = (
      await c.query<OrderRow>(`${ORDER_SQL} WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [orderIds])
    ).rows;
    const bookings = (
      await c.query<BookingRow>(`${BOOKING_SQL} WHERE order_id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [
        orderIds,
      ])
    ).rows.map(toBooking);
    const deliveries = (
      await c.query<{ order_id: string; state: string }>(
        "SELECT order_id, state FROM deliveries WHERE order_id = ANY($1::uuid[])",
        [orderIds]
      )
    ).rows.map((d) => ({ orderId: d.order_id, state: d.state as never }));
    const plan = planEventCancellation({
      orders: orders.map((o) => ({ id: o.id, state: o.state })),
      bookings,
      deliveries,
    });

    const back: { itemId: string; quantity: number }[] = [];
    for (const row of orders.filter((o) => plan.cancel.includes(o.id))) {
      for (const b of bookings.filter((x) => x.orderId === row.id && OPEN_BOOKINGS.includes(x.state)))
        await c.query("UPDATE bookings SET state = 'CANCELLED', version = version + 1 WHERE id = $1", [b.id]);
      // A line reported short stays off the shelf: the store has none of it.
      back.push(...(await releasableLines(c, row.id, row.lines as Order["lines"])));
      await moveOrder(c, row, ["CANCEL_REQUESTED", "CANCELLED"], "SYSTEM", correlationId);
    }
    await releaseStock(c, back);

    // The event row last. Checkout may have linked another order meanwhile: then nothing changes.
    const row = await eventOrFail(c, id, true);
    assertEventTransition(row.state, "CANCELLED");
    if ([...row.order_ids].sort().join() !== orderIds.join())
      throw new ApiError("VERSION_CONFLICT", "The event gained an order meanwhile; try again");
    await sameReviewing(c, id, reviewing);
    const at = iso();
    await c.query(
      "UPDATE events SET state = 'CANCELLED', cancel_reason = $2, updated_at = $3 WHERE id = $1",
      [id, why, at]
    );
    await audit(c, {
      actorId: actor.id,
      organizationId: actor.organizationId,
      command: "event.cancel",
      outcome: "OK",
      correlationId,
    });
    await appendEvent(c, {
      topic: "event.cancelled",
      aggregateType: "Event",
      aggregateId: id,
      payload: { orderIds: plan.cancel },
      correlationId,
    });
    // Journaled after the event's own move, as the engine does.
    await withdrawReviewing(c, reviewing, correlationId);
    return toEvent({ ...row, state: "CANCELLED", updated_at: new Date(at) });
  });
