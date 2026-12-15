import { can } from "@bp/domain";
import type { Actor } from "@bp/contracts";
import type { Database } from "../db/database";
import type { Logger } from "./logger";
import { drainOutbox, eventsAfter, type OutboxEvent } from "./outbox";

/** Who an event concerns: `user:<id>`, `org:<id>` or `all`. */
export type Audience = string;

export interface Published extends OutboxEvent {
  audience: ReadonlySet<Audience>;
}

/** The audiences a principal belongs to; platform roles with audit.read see the whole journal instead. */
export function audiencesOf(actor: Actor): Set<Audience> {
  const mine = new Set<Audience>(["all", `user:${actor.id}`]);
  if (actor.organizationId) mine.add(`org:${actor.organizationId}`);
  return mine;
}

export const seesJournal = (actor: Actor) => can(actor, "audit.read");

export const concerns = (actor: Actor, e: Published, mine = audiencesOf(actor)) =>
  seesJournal(actor) || [...e.audience].some((a) => mine.has(a));

type Rows = { id: string; a: string[] }[];

/**
 * Who each event concerns, read from the records it is about: the customer and the provider of an
 * order and everything hanging off it, the organizer and the providers of an event, the customer of
 * a ticket, the provider of a stock level. Catalog listing changes concern everyone.
 */
async function resolve(db: Database, events: OutboxEvent[]): Promise<Map<string, Set<Audience>>> {
  const ids = (type: string) => [
    ...new Set(events.filter((e) => e.aggregateType === type).map((e) => e.aggregateId)),
  ];
  // Keyed by type and id: a stock level and a catalog listing share the item's id but not its audience.
  const key = (type: string, id: string) => `${type}:${id}`;
  const out = new Map<string, Set<Audience>>();
  const add = (type: string, rows: Rows) => {
    for (const r of rows) {
      const s = out.get(key(type, r.id)) ?? new Set<Audience>();
      for (const a of r.a) if (a) s.add(a);
      out.set(key(type, r.id), s);
    }
  };
  const q = async (type: string, sql: string) => {
    const list = ids(type).filter((id) => /^[0-9a-f-]{36}$/.test(id));
    if (list.length) add(type, (await db.query<Rows[number]>(sql, [list])).rows);
  };
  const eventAudience = `ARRAY['user:' || e.owner_id] || ARRAY(
      SELECT DISTINCT 'org:' || o.provider_id FROM orders o WHERE o.id = ANY(e.order_ids))`;
  await q(
    "Order",
    "SELECT id::text, ARRAY['user:' || user_id, 'org:' || provider_id] AS a FROM orders WHERE id = ANY($1::uuid[])"
  );
  await q(
    "Booking",
    `SELECT b.id::text, ARRAY['user:' || o.user_id, 'org:' || b.provider_id] AS a
       FROM bookings b JOIN orders o ON o.id = b.order_id WHERE b.id = ANY($1::uuid[])`
  );
  await q(
    "Delivery",
    // The assigned driver and the driver a pending offer went to, as the driver's own queue shows.
    `SELECT d.id::text, ARRAY['user:' || o.user_id, 'org:' || d.provider_id, 'user:' || d.driver_id] || ARRAY(
              SELECT 'user:' || (x ->> 'driverId') FROM jsonb_array_elements(d.assignments) x
               WHERE x ->> 'status' = 'OFFERED') AS a
       FROM deliveries d JOIN orders o ON o.id = d.order_id WHERE d.id = ANY($1::uuid[])`
  );
  await q(
    "Substitution",
    `SELECT s.id::text, ARRAY['user:' || o.user_id, 'org:' || s.provider_id] AS a
       FROM substitutions s JOIN orders o ON o.id = s.order_id WHERE s.id = ANY($1::uuid[])`
  );
  await q("Event", `SELECT e.id::text, ${eventAudience} AS a FROM events e WHERE e.id = ANY($1::uuid[])`);
  await q(
    "EventRevision",
    `SELECT r.id::text, ${eventAudience} AS a
       FROM event_revisions r JOIN events e ON e.id = r.event_id WHERE r.id = ANY($1::uuid[])`
  );
  await q(
    "Ticket",
    "SELECT id::text, ARRAY['user:' || customer_id] AS a FROM support_tickets WHERE id = ANY($1::uuid[])"
  );
  await q(
    "CheckoutSession",
    "SELECT id::text, ARRAY['user:' || user_id] AS a FROM checkout_sessions WHERE id = ANY($1::uuid[])"
  );
  await q(
    "Inventory",
    "SELECT id::text, ARRAY['org:' || provider_id] AS a FROM catalog_items WHERE id = ANY($1::uuid[])"
  );
  for (const id of ids("CatalogItem")) out.set(key("CatalogItem", id), new Set(["all"]));
  return out;
}

/**
 * The outbox publisher and the live feed behind GET /events/stream (docs/03 outbox, docs/06 "Events
 * and subscriptions"). Every tick it publishes committed events (any number of API instances may run
 * it; the outbox lets one publish at a time), reads what was published since its last look, works
 * out once who each event concerns and hands the batch to the open streams. Streams that resume from
 * a cursor read the backlog themselves with `after`.
 */
export class EventHub {
  /** Undefined until the first tick reads where the published journal ends. */
  private last: number | undefined;
  /** Bumped by reset(), so a tick that read the old journal does not move the new head. */
  private generation = 0;
  /**
   * The journal epoch in sim_state when this hub last looked (ADR-032). A /sim reset handled by
   * another API instance bumps it; this hub then starts over as if the reset had been its own.
   */
  private epoch: number | undefined;
  /**
   * How long one /events/stream response may stay open before it ends and the client reconnects
   * from its cursor (serverless functions have a maximum duration). Unlimited by default.
   */
  streamMaxMs = 0;
  private busy = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<(events: Published[]) => void>();
  private readonly resetListeners = new Set<() => void>();

  constructor(
    private readonly db: Database,
    private readonly logger: Logger,
    private readonly pollMs = 1000
  ) {}

  /** Starts polling. The app comes up even with the database down; the first good tick sets the head. */
  async start(): Promise<void> {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.pollMs);
    this.timer.unref();
    await this.tick();
  }

  /** Nest calls this when the app closes. */
  onModuleDestroy(): void {
    this.stop();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.listeners.clear();
    this.resetListeners.clear();
  }

  /** The newest position handed to the streams: a new stream with no cursor starts here. */
  get head(): number {
    return this.last ?? 0;
  }

  subscribe(fn: (events: Published[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Called when the journal starts over (the development simulation's reset). */
  onReset(fn: () => void): () => void {
    this.resetListeners.add(fn);
    return () => this.resetListeners.delete(fn);
  }

  /**
   * The journal was emptied (POST /sim/reset): positions start again from 1, so the hub reads from
   * the start of the new journal (anything committed since the reset still reaches the streams), a
   * tick already under way is discarded, and open streams end so their clients reconnect without a
   * stale cursor.
   */
  reset(epoch?: number): void {
    if (epoch !== undefined) this.epoch = epoch;
    this.last = 0;
    this.generation++;
    for (const fn of [...this.resetListeners]) fn();
  }

  /** Published events after `cursor`, up to the hub's head, with their audiences. */
  async after(cursor: number, limit = 500): Promise<Published[]> {
    const events = (await eventsAfter(this.db, cursor, limit)).filter((e) => e.position <= this.head);
    return this.withAudience(events);
  }

  /** One publish-and-fan-out round; exported for tests and the shutdown path. */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const generation = this.generation;
    try {
      const { rows: state } = await this.db.query<{ epoch: number }>(
        "SELECT journal_epoch AS epoch FROM sim_state WHERE id = 1"
      );
      const epoch = state[0]?.epoch ?? 0;
      if (this.epoch !== undefined && epoch !== this.epoch && generation === this.generation) {
        // Another instance reset the journal: read the new one from its start, end open streams.
        this.reset(epoch);
        return;
      }
      this.epoch = epoch;
      while ((await drainOutbox(this.db, async () => undefined)) === 100);
      if (this.last === undefined) {
        const { rows } = await this.db.query<{ p: string | null }>("SELECT max(position) AS p FROM outbox");
        if (generation === this.generation) this.last = Number(rows[0]?.p ?? 0);
        return;
      }
      for (;;) {
        const events = await eventsAfter(this.db, this.last, 500);
        if (!events.length) break;
        const published = await this.withAudience(events);
        // A reset while this round read the old journal: the next tick starts on the new one.
        if (generation !== this.generation) return;
        this.last = events[events.length - 1]!.position;
        for (const fn of this.listeners) fn(published);
        if (events.length < 500) break;
      }
    } catch (e) {
      // The name only: a driver message can carry connection details.
      this.logger.error("event publishing failed", { error: (e as Error).name });
    } finally {
      this.busy = false;
    }
  }

  private async withAudience(events: OutboxEvent[]): Promise<Published[]> {
    if (!events.length) return [];
    const who = await resolve(this.db, events);
    return events.map((e) => ({
      ...e,
      audience: who.get(`${e.aggregateType}:${e.aggregateId}`) ?? new Set<Audience>(),
    }));
  }
}
