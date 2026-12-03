import type { Actor, AuditEvent, Notification, NotificationFeed, TimelineEntry } from "@bp/contracts";
import { can, type OpsAction } from "@bp/domain";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { drainOutbox } from "../platform/outbox";

/*
 * docs/05 "Notifications" and the event's journal timeline (M6.5c3), read from the published outbox
 * the way the engine reads its journal (packages/api-client mock.ts: notificationFeed, opsFeed,
 * platformFeed, eventTimeline). Nothing is copied: a feed is the journal seen through who did what to
 * whose records. Sequences are outbox positions; only how far each profile has read is stored.
 */

type Agg = Notification["aggregateType"];

const AGG: Record<string, Agg> = {
  Order: "ORDER",
  Booking: "BOOKING",
  Delivery: "DELIVERY",
  Substitution: "SUBSTITUTION",
  Event: "EVENT",
  EventRevision: "EVENT_REVISION",
  Ticket: "TICKET",
};

interface Entry {
  position: number;
  id: string;
  /** The engine's journal name, e.g. `order.accepted`. */
  type: string;
  aggregateType: Agg;
  aggregateId: string;
  /** Who did it: a user id, or "system" for the scheduled jobs and automatic steps. */
  actor: string;
  /** The organization the actor acted for, if they acted as staff. */
  actorOrg: string | null;
  payload: Record<string, unknown>;
  at: string;
}

interface Row {
  position: string;
  id: string;
  topic: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  actor: string | null;
  actor_org: string | null;
  occurred_at: Date;
}

/** The journal name of an outbox event: given, or the topic with the new state for `*.updated`. */
export function journalType(topic: string, payload: Record<string, unknown>): string {
  if (typeof payload.type === "string") return payload.type;
  if (topic.endsWith(".updated") && typeof payload.state === "string")
    return `${topic.slice(0, -".updated".length)}.${payload.state.toLowerCase()}`;
  return topic;
}

const SELECT = `
  SELECT o.position, o.id, o.topic, o.aggregate_type, o.aggregate_id, o.payload, o.occurred_at,
         COALESCE(o.payload ->> 'actor', a.actor_id) AS actor,
         CASE WHEN o.payload ? 'actor' THEN NULL ELSE a.organization_id::text END AS actor_org
    FROM outbox o
    -- The command that wrote the event is the audit record of the same transaction; correlation
    -- ids are the client's and may be shared by several commands.
    LEFT JOIN LATERAL (
      SELECT actor_id, organization_id FROM audit_log l
       WHERE l.outcome = 'OK'
         AND (l.tx = o.tx OR (o.tx IS NULL AND l.tx IS NULL AND l.correlation_id = o.correlation_id))
       ORDER BY l.sequence LIMIT 1) a ON true
   WHERE o.position IS NOT NULL`;

const toEntry = (r: Row): Entry | undefined => {
  const aggregateType = AGG[r.aggregate_type];
  if (!aggregateType) return undefined;
  return {
    position: Number(r.position),
    id: r.id,
    type: journalType(r.topic, r.payload),
    aggregateType,
    aggregateId: r.aggregate_id,
    actor: r.actor ?? "system",
    actorOrg: r.actor_org,
    payload: r.payload,
    at: r.occurred_at.toISOString(),
  };
};

/** Publishes what is committed, so a feed read right after a command already shows it. */
async function publish(db: Database) {
  while ((await drainOutbox(db, async () => undefined)) === 100);
}

async function entries(db: Database, where: string, params: unknown[], limit = 1000): Promise<Entry[]> {
  const { rows } = await db.query<Row>(
    `${SELECT} AND (${where}) ORDER BY o.position DESC LIMIT ${limit}`,
    params
  );
  return rows.flatMap((r) => toEntry(r) ?? []);
}

const short = (id: string) => id.slice(-6).toUpperCase();

/* ---------- read state ---------- */

async function readUpTo(db: Queryable, membershipId: string): Promise<number> {
  const { rows } = await db.query<{ up_to: string }>(
    "SELECT up_to FROM notification_reads WHERE membership_id = $1",
    [membershipId]
  );
  return Number(rows[0]?.up_to ?? 0);
}

const feed = (items: Notification[]): NotificationFeed => ({
  unread: items.filter((n) => !n.read).length,
  items,
});

const item = (e: Entry, aggregateType: Agg, href: string, params: Record<string, string>, read: number) => ({
  id: e.id,
  sequence: e.position,
  type: e.type.replace(/\./g, "_"),
  aggregateType,
  aggregateId: e.aggregateId,
  href,
  params,
  at: e.at,
  read: e.position <= read,
});

/* ---------- the customer ---------- */

/** What others (or the system) did to the customer's own records. */
const NOTIFY: Record<string, Agg> = {
  "order.accepted": "ORDER",
  "order.rejected": "ORDER",
  "order.fulfilling": "ORDER",
  "order.fulfilled": "ORDER",
  "order.fulfillment_failed": "ORDER",
  "order.cancelled": "ORDER",
  "order.cancel_denied": "ORDER",
  "order.lines_changed": "ORDER",
  "substitution.awaiting_approval": "SUBSTITUTION",
  "substitution.expired": "SUBSTITUTION",
  "event.revision.applied": "EVENT_REVISION",
  "event.revision.rejected": "EVENT_REVISION",
  "event.revision.conflict": "EVENT_REVISION",
  "event.live": "EVENT",
  "event.completed": "EVENT",
  "event.cancelled": "EVENT",
  "event.message_posted": "EVENT",
  "ticket.agent_replied": "TICKET",
  "ticket.resolved": "TICKET",
};

async function customerFeed(db: Database, actor: Actor, read: number): Promise<Notification[]> {
  const all = await entries(
    db,
    `(o.aggregate_type = 'Order' AND o.aggregate_id IN (SELECT id::text FROM orders WHERE user_id = $1))
     OR (o.aggregate_type = 'Substitution' AND o.aggregate_id IN (
           SELECT s.id::text FROM substitutions s JOIN orders x ON x.id = s.order_id WHERE x.user_id = $1))
     OR (o.aggregate_type = 'Event' AND o.aggregate_id IN (SELECT id::text FROM events WHERE owner_id = $1))
     OR (o.aggregate_type = 'EventRevision' AND o.aggregate_id IN (
           SELECT r.id::text FROM event_revisions r JOIN events e ON e.id = r.event_id WHERE e.owner_id = $1))
     OR (o.aggregate_type = 'Ticket' AND o.aggregate_id IN (
           SELECT id::text FROM support_tickets WHERE customer_id = $1))`,
    [actor.id]
  );
  const picked = all
    .filter((e) => NOTIFY[e.type] === e.aggregateType && e.actor !== actor.id)
    .filter((e) => e.type !== "event.message_posted" || e.payload.author === "TEAM")
    .slice(0, 50);
  const subs = await substitutions(db, picked);
  const titles = await eventTitles(db, picked);
  return picked.map((e) => {
    if (e.aggregateType === "ORDER")
      return item(e, "ORDER", `/orders/${e.aggregateId}`, { order: short(e.aggregateId) }, read);
    if (e.aggregateType === "SUBSTITUTION") {
      const x = subs.get(e.aggregateId);
      return item(e, "SUBSTITUTION", `/orders/${x?.order_id ?? ""}`, { item: x?.original_title ?? "" }, read);
    }
    if (e.aggregateType === "EVENT" || e.aggregateType === "EVENT_REVISION") {
      const eventId = e.aggregateType === "EVENT" ? e.aggregateId : String(e.payload.eventId ?? "");
      return item(e, e.aggregateType, `/events/${eventId}`, { title: titles.get(eventId) ?? "" }, read);
    }
    return item(e, "TICKET", `/support/${e.aggregateId}`, {}, read);
  });
}

/* ---------- stores and professionals ---------- */

/** New work and customer or team decisions on the organization's own records. */
const OPS_NOTIFY: Record<string, Agg> = {
  "order.created": "ORDER",
  "order.cancel_requested": "ORDER",
  "order.lines_changed": "ORDER",
  "substitution.approved": "SUBSTITUTION",
  "substitution.rejected": "SUBSTITUTION",
  "substitution.expired": "SUBSTITUTION",
  "booking.pending": "BOOKING",
  "booking.confirmed": "BOOKING",
  "event.revision.applied": "EVENT_REVISION",
};

async function orgFeed(db: Database, org: string, read: number): Promise<Notification[]> {
  const all = await entries(
    db,
    // A service order is worked as its booking; the booking notification covers it.
    `(o.aggregate_type = 'Order' AND o.aggregate_id IN (
        SELECT id::text FROM orders x WHERE x.provider_id = $1
           AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.order_id = x.id)))
     OR (o.aggregate_type = 'Substitution' AND o.aggregate_id IN (
           SELECT id::text FROM substitutions WHERE provider_id = $1))
     OR (o.aggregate_type = 'Booking' AND o.aggregate_id IN (SELECT id::text FROM bookings WHERE provider_id = $1))
     OR (o.aggregate_type = 'EventRevision' AND o.aggregate_id IN (
           SELECT id::text FROM event_revisions WHERE impact -> 'affectedProviderIds' ? $1::text))`,
    [org]
  );
  // Nobody is told what their own organization did; a member acting as a customer is a customer.
  const picked = all.filter((e) => OPS_NOTIFY[e.type] === e.aggregateType && e.actorOrg !== org).slice(0, 50);
  const subs = await substitutions(db, picked);
  const revisions = await revisionEvents(db, picked);
  const titles = await eventTitles(db, picked, revisions);
  return picked.map((e) => {
    if (e.aggregateType === "ORDER")
      return item(e, "ORDER", `/orders/${e.aggregateId}`, { order: short(e.aggregateId) }, read);
    if (e.aggregateType === "SUBSTITUTION") {
      const x = subs.get(e.aggregateId)!;
      return item(
        e,
        "SUBSTITUTION",
        `/orders/${x.order_id}`,
        { item: x.original_title, order: short(x.order_id) },
        read
      );
    }
    if (e.aggregateType === "BOOKING")
      return item(e, "BOOKING", `/bookings/${e.aggregateId}`, { booking: short(e.aggregateId) }, read);
    const eventId = revisions.get(e.aggregateId) ?? "";
    return item(e, "EVENT_REVISION", `/events#pevent-${eventId}`, { title: titles.get(eventId) ?? "" }, read);
  });
}

/* ---------- the platform ---------- */

/** What platform roles must act on: deliveries without a driver or that failed, help requests, changes to approve. */
const PLATFORM_NOTIFY: Record<string, { aggregateType: Agg; action: OpsAction }> = {
  "delivery.created": { aggregateType: "DELIVERY", action: "delivery.assign" },
  "delivery.offer_declined": { aggregateType: "DELIVERY", action: "delivery.assign" },
  "delivery.delivery_failed": { aggregateType: "DELIVERY", action: "delivery.assign" },
  "ticket.opened": { aggregateType: "TICKET", action: "ticket.work" },
  "ticket.reopened": { aggregateType: "TICKET", action: "ticket.work" },
  "event.revision.proposed": { aggregateType: "EVENT_REVISION", action: "event.approve" },
};

async function platformFeed(db: Database, actor: Actor, read: number): Promise<Notification[]> {
  const actions = [...new Set(Object.values(PLATFORM_NOTIFY).map((x) => x.action))];
  if (!actions.some((a) => can(actor, a)))
    throw new ApiError("FORBIDDEN_SCOPE", "This role has no notification feed");
  const types = Object.keys(PLATFORM_NOTIFY).filter((t) => can(actor, PLATFORM_NOTIFY[t]!.action));
  const all = await entries(db, "o.aggregate_type IN ('Delivery', 'Ticket', 'EventRevision')", []);
  const picked = all
    .filter((e) => types.includes(e.type) && PLATFORM_NOTIFY[e.type]!.aggregateType === e.aggregateType)
    .filter((e) => e.actor !== actor.id)
    .slice(0, 50);
  const deliveries = new Map(
    (
      await db.query<{ id: string; order_id: string }>(
        "SELECT id::text, order_id::text FROM deliveries WHERE id::text = ANY($1)",
        [picked.filter((e) => e.aggregateType === "DELIVERY").map((e) => e.aggregateId)]
      )
    ).rows.map((r) => [r.id, r.order_id])
  );
  const revisions = await revisionEvents(db, picked);
  const titles = await eventTitles(db, picked, revisions);
  return picked.map((e) => {
    if (e.aggregateType === "DELIVERY")
      return item(e, "DELIVERY", "/dispatch", { order: short(deliveries.get(e.aggregateId) ?? "") }, read);
    if (e.aggregateType === "TICKET")
      return item(e, "TICKET", "/support", { ticket: short(e.aggregateId) }, read);
    const eventId = revisions.get(e.aggregateId) ?? "";
    return item(e, "EVENT_REVISION", "/events", { title: titles.get(eventId) ?? "" }, read);
  });
}

/* ---------- lookups ---------- */

async function substitutions(db: Queryable, es: Entry[]) {
  const ids = es.filter((e) => e.aggregateType === "SUBSTITUTION").map((e) => e.aggregateId);
  const { rows } = await db.query<{ id: string; order_id: string; original_title: string }>(
    "SELECT id::text, order_id::text, original_title FROM substitutions WHERE id::text = ANY($1)",
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r]));
}

async function revisionEvents(db: Queryable, es: Entry[]) {
  const ids = es.filter((e) => e.aggregateType === "EVENT_REVISION").map((e) => e.aggregateId);
  const { rows } = await db.query<{ id: string; event_id: string }>(
    "SELECT id::text, event_id::text FROM event_revisions WHERE id::text = ANY($1)",
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r.event_id]));
}

async function eventTitles(db: Queryable, es: Entry[], revisions?: Map<string, string>) {
  const ids = es.flatMap((e) =>
    e.aggregateType === "EVENT"
      ? [e.aggregateId]
      : e.aggregateType === "EVENT_REVISION"
        ? [revisions?.get(e.aggregateId) ?? String(e.payload.eventId ?? "")]
        : []
  );
  const { rows } = await db.query<{ id: string; title: string | null }>(
    "SELECT id::text, details ->> 'title' AS title FROM events WHERE id::text = ANY($1)",
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r.title ?? ""]));
}

/* ---------- commands ---------- */

/** The feed of whoever asks: a customer's, their organization's, or the platform's. */
export async function listNotifications(db: Database, actor: Actor, membershipId: string) {
  await publish(db);
  const read = await readUpTo(db, membershipId);
  if (actor.role === "CUSTOMER") return feed(await customerFeed(db, actor, read));
  if (actor.organizationId) return feed(await orgFeed(db, actor.organizationId, read));
  return feed(await platformFeed(db, actor, read));
}

/** Read state only moves forward and never past the journal. */
export async function markNotificationsRead(db: Database, actor: Actor, membershipId: string, upTo: number) {
  // Refuse first for a role with no feed, as reading it would.
  if (actor.role !== "CUSTOMER" && !actor.organizationId) await platformFeed(db, actor, 0);
  await publish(db);
  await db.query(
    `INSERT INTO notification_reads (membership_id, up_to)
     VALUES ($1, LEAST($2::bigint, (SELECT COALESCE(max(position), 0) FROM outbox)))
     ON CONFLICT (membership_id) DO UPDATE SET up_to = GREATEST(notification_reads.up_to, EXCLUDED.up_to)`,
    [membershipId, upTo]
  );
  return listNotifications(db, actor, membershipId);
}

/* ---------- the event timeline ---------- */

const TIMELINE = new Set([
  "event.confirmed",
  "event.updated",
  "event.orders_linked",
  "event.preparing",
  "event.live",
  "event.completed",
  "event.cancelled",
  "event.on_hold",
  "event.revision.reviewing",
  "event.revision.applied",
  "event.revision.rejected",
  "event.revision.withdrawn",
  "event.revision.conflict",
  "order.created",
  "order.accepted",
  "order.rejected",
  "order.preparing",
  "order.ready",
  "order.fulfilling",
  "order.fulfilled",
  "order.fulfillment_failed",
  "order.cancelled",
  "order.lines_changed",
  "order.line_substituted",
  "substitution.awaiting_approval",
  "substitution.approved",
  "substitution.rejected",
  "substitution.expired",
]);

/** The organizer's event history, newest first: who moved the event, its orders and its substitutions. */
export async function eventTimeline(
  db: Database,
  ownerId: string,
  eventId: string
): Promise<TimelineEntry[]> {
  const { rows } = await db.query<{ owner_id: string; order_ids: string[] }>(
    "SELECT owner_id::text, order_ids::text[] AS order_ids FROM events WHERE id = $1",
    [eventId]
  );
  if (!rows[0] || rows[0].owner_id !== ownerId) throw new ApiError("RESOURCE_NOT_FOUND", "Event not found");
  const orders = rows[0].order_ids;
  await publish(db);
  const all = await entries(
    db,
    `(o.aggregate_type = 'Event' AND o.aggregate_id = $1::text)
     OR (o.aggregate_type = 'EventRevision' AND o.payload ->> 'eventId' = $1::text)
     OR (o.aggregate_type = 'Order' AND o.aggregate_id = ANY($2::text[]))
     OR (o.aggregate_type = 'Substitution' AND o.payload ->> 'orderId' = ANY($2::text[]))`,
    [eventId, orders],
    5000
  );
  const picked = all.filter((e) => TIMELINE.has(e.type));
  const actors = [...new Set(picked.map((e) => e.actor))];
  const roles = new Map<string, string[]>();
  for (const r of (
    await db.query<{ user_id: string; role: string; organization_id: string | null }>(
      "SELECT user_id::text, role, organization_id::text FROM memberships WHERE user_id::text = ANY($1)",
      [actors]
    )
  ).rows)
    roles.set(r.user_id, [...(roles.get(r.user_id) ?? []), r.role]);
  const by = (actor: string): TimelineEntry["by"] => {
    if (actor === ownerId) return "ORGANIZER";
    const mine = roles.get(actor) ?? [];
    if (mine.some((r) => r === "PARTNER_STAFF" || r === "PROFESSIONAL" || r === "DRIVER")) return "PROVIDER";
    if (mine.includes("CUSTOMER") && mine.length === 1) return "ORGANIZER";
    // The platform's staff and its automatic steps, as the engine credits them.
    return "TEAM";
  };
  return picked.map((e) => ({
    sequence: e.position,
    type: e.type.replace(/\./g, "_"),
    aggregateType: e.aggregateType as TimelineEntry["aggregateType"],
    aggregateId: e.aggregateId,
    by: by(e.actor),
    at: e.at,
  }));
}

/* ---------- the journal (audit.read) ---------- */

const AUDIT_AGG: Record<string, AuditEvent["aggregateType"]> = {
  ...AGG,
  Inventory: "INVENTORY",
  CatalogItem: "CATALOG",
  Simulation: "SIMULATION",
};

/** Who "the system" is in the journal: scheduled jobs and automatic steps have no user. */
export const SYSTEM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The platform's journal, newest first (the engine's `listAudit`): every published domain event with
 * who did it and for which organization. Payloads carry ids and states, never what people wrote.
 */
export async function listAudit(db: Database, actor: Actor, limit = 100): Promise<AuditEvent[]> {
  if (!can(actor, "audit.read"))
    throw new ApiError("FORBIDDEN_SCOPE", "Only platform roles read the journal");
  await publish(db);
  const n = Math.min(Math.max(1, Math.trunc(limit)), 500);
  const types = Object.keys(AUDIT_AGG);
  const { rows } = await db.query<Row & { correlation_id: string }>(
    `${SELECT.replace("SELECT o.position,", "SELECT o.correlation_id, o.position,")}
       AND o.aggregate_type = ANY($1) ORDER BY o.position DESC LIMIT ${n}`,
    [types]
  );
  return rows.map((r) => ({
    eventId: r.id,
    sequence: Number(r.position),
    aggregateType: AUDIT_AGG[r.aggregate_type]!,
    aggregateId: r.aggregate_id,
    aggregateVersion: typeof r.payload.version === "number" ? r.payload.version : 0,
    eventType: journalType(r.topic, r.payload),
    actorId: r.actor && UUID_RE.test(r.actor) ? r.actor : SYSTEM_ACTOR_ID,
    organizationId: r.actor_org,
    occurredAt: r.occurred_at.toISOString(),
    correlationId: r.correlation_id,
    payload: r.payload,
  }));
}
