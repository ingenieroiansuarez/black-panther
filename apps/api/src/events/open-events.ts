import { randomUUID } from "node:crypto";
import { EventDetails, EventDraft, EventRecord, type CatalogItem } from "@bp/contracts";
import { EVENT_TASK_KEYS, isEventClosed, quoteEvent } from "@bp/domain";
import { findItem } from "../catalog/catalog.repo";
import type { Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { appendEvent } from "../platform/outbox";
import { clock } from "../platform/clock";

/*
 * What checkout needs from events (FLOW-002, ADR-027 rule 2): which cart line came from which draft,
 * when the event starts, and opening the event workspace once the lines are bought. Kept apart from the
 * event commands so the checkout code can use it without depending on them.
 */

/** Cart line id -> the event draft it came from. Callers hold the cart's row lock. */
export async function loadDraftLines(c: Queryable, userId: string): Promise<Record<string, string>> {
  const { rows } = await c.query<{ draft_lines: Record<string, string> }>(
    "SELECT draft_lines FROM carts WHERE user_id = $1",
    [userId]
  );
  return rows[0]?.draft_lines ?? {};
}

/** Keeps only the links of lines still in the cart, so the map never grows past the cart. */
export async function saveDraftLines(
  c: Queryable,
  userId: string,
  links: Record<string, string>,
  lineIds: readonly string[]
) {
  const kept = Object.fromEntries(Object.entries(links).filter(([line]) => lineIds.includes(line)));
  await c.query("UPDATE carts SET draft_lines = $2 WHERE user_id = $1", [userId, JSON.stringify(kept)]);
}

/** The customer's draft, or not found (another customer's draft is not found either). */
export async function loadDraft(c: Queryable, userId: string, id: string, lock = false) {
  const { rows } = await c.query<{ draft: EventDraft }>(
    `SELECT draft FROM event_drafts WHERE id = $1 AND user_id = $2${lock ? " FOR UPDATE" : ""}`,
    [id, userId]
  );
  return rows[0]?.draft;
}

/** When each draft's event starts: a service bought for an event is booked for the event's start. */
export async function eventStarts(
  c: Queryable,
  userId: string,
  draftIds: readonly string[]
): Promise<Map<string, string>> {
  const starts = new Map<string, string>();
  for (const id of new Set(draftIds)) {
    const at = (await loadDraft(c, userId, id))?.dateTime;
    if (at) starts.set(id, at);
  }
  return starts;
}

/** Catalog items for a quote, active or not (the quote prices what the draft names). */
export async function catalogFor(c: Queryable, ids: readonly string[]) {
  const items = new Map<string, CatalogItem>();
  for (const id of new Set(ids)) {
    const found = await findItem(c, id);
    if (found) items.set(id, found.item);
  }
  return (id: string) => items.get(id);
}

export interface EventRow {
  id: string;
  owner_id: string;
  draft_id: string;
  order_ids: string[];
  state: EventRecord["state"];
  version: number;
  details: EventDetails;
  quote_total_minor: number;
  currency: string;
  tasks: EventRecord["tasks"];
  created_at: Date;
  updated_at: Date;
}
export const EVENT_SQL = `SELECT id, owner_id, draft_id, order_ids, state, version, details, quote_total_minor, currency,
                          tasks, created_at, updated_at FROM events`;
export const toEvent = (r: EventRow): EventRecord => ({
  id: r.id,
  ownerId: r.owner_id,
  draftId: r.draft_id,
  orderIds: [...r.order_ids].sort(),
  state: r.state,
  version: r.version,
  details: r.details,
  quoteTotal: { currency: r.currency, minorUnits: r.quote_total_minor },
  tasks: r.tasks,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

/**
 * Opens an event workspace for each event draft whose lines were just bought (same rule as the
 * simulator's `openEventsFor`). A later partial checkout of the same draft links its orders to the
 * event already open. A draft missing its date, guests, venue or title opens nothing.
 * Runs at the end of checkout, after the stock locks: the event row is the last lock taken.
 */
export async function openEventsFor(
  c: Queryable,
  userId: string,
  committedLineIds: readonly string[],
  orderByLine: ReadonlyMap<string, string>,
  draftLines: Record<string, string>,
  correlationId: string
) {
  const drafts = new Map<string, Set<string>>();
  for (const lineId of committedLineIds) {
    const draftId = draftLines[lineId];
    if (!draftId) continue;
    if (!drafts.has(draftId)) drafts.set(draftId, new Set());
    const orderId = orderByLine.get(lineId);
    if (orderId) drafts.get(draftId)!.add(orderId);
  }
  for (const [draftId, orderIds] of drafts) {
    const at = clock.iso();
    const { rows } = await c.query<EventRow>(`${EVENT_SQL} WHERE draft_id = $1 FOR UPDATE`, [draftId]);
    const existing = rows[0];
    if (existing) {
      // Checked before payment too; this is the same check under the event's lock, so a cancel that
      // committed meanwhile rolls the whole checkout back rather than leaving orders outside the event.
      if (isEventClosed(existing.state))
        throw new ApiError(
          "INVALID_TRANSITION",
          `This event is ${existing.state}; remove its items from the cart`,
          {
            eventId: existing.id,
            allowedActions: [],
          }
        );
      const added = [...orderIds].filter((x) => !existing.order_ids.includes(x));
      if (!added.length) continue;
      await c.query("UPDATE events SET order_ids = $2, updated_at = $3 WHERE id = $1", [
        existing.id,
        [...existing.order_ids, ...added].sort(),
        at,
      ]);
      await appendEvent(c, {
        topic: "event.orders_linked",
        aggregateType: "Event",
        aggregateId: existing.id,
        payload: { orderIds: added },
        correlationId,
      });
      continue;
    }
    const d = await loadDraft(c, userId, draftId);
    if (!d || !d.dateTime || !d.guestCount || !d.venue || !d.title) continue;
    const details = EventDetails.parse({
      title: d.title,
      dateTime: d.dateTime,
      durationHours: d.durationHours,
      guestCount: d.guestCount,
      venue: d.venue,
      items: d.items,
    });
    const quote = quoteEvent(
      details.items,
      await catalogFor(
        c,
        details.items.map((i) => i.referenceId)
      )
    );
    const e = EventRecord.parse({
      id: randomUUID(),
      ownerId: userId,
      draftId,
      orderIds: [...orderIds].sort(),
      state: "CONFIRMED",
      version: 1,
      details,
      quoteTotal: quote.total,
      tasks: EVENT_TASK_KEYS.map((key) => ({ id: randomUUID(), key, done: false })),
      createdAt: at,
      updatedAt: at,
    });
    await c.query(
      `INSERT INTO events (id, owner_id, draft_id, order_ids, state, version, details, quote_total_minor, currency,
                           tasks, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        e.id,
        userId,
        draftId,
        e.orderIds,
        e.state,
        e.version,
        JSON.stringify(e.details),
        e.quoteTotal.minorUnits,
        e.quoteTotal.currency,
        JSON.stringify(e.tasks),
        at,
        at,
      ]
    );
    await appendEvent(c, {
      topic: "event.confirmed",
      aggregateType: "Event",
      aggregateId: e.id,
      payload: { draftId, orderIds: e.orderIds },
      correlationId,
    });
  }
}
