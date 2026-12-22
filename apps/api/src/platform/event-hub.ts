import { can } from "@bp/domain";
import type { Actor } from "@bp/contracts";
import type { Database } from "../db/database";
import type { Logger } from "./logger";
import type { Telemetry } from "./telemetry";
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

/** Network failures and PostgreSQL's transient classes (connection, resources, operator, system, conflicts). */
const TRANSIENT_NODE = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
export function isTransient(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") {
    if (TRANSIENT_NODE.has(code)) return true;
    if (/^(08|53|57|58)/.test(code) || code === "40001" || code === "40P01") return true;
  }
  // node-postgres reports a lost or timed-out connection without a code.
  return /connection terminated|connection timeout|timeout exceeded/i.test(
    (err as Error | null)?.message ?? ""
  );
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
  /**
   * Bounded retries (ADR-033): how many rounds in a row may fail to work out a batch's audience
   * before the hub tries its events one by one and sets aside, as dead letters, those that still fail.
   */
  maxAttempts = 3;
  /** Rounds in a row that failed at the same head, and that head. Per instance, like the head. */
  private failures = 0;
  private failedAt: number | undefined;
  private busy = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<(events: Published[]) => void>();
  private readonly resetListeners = new Set<() => void>();

  constructor(
    private readonly db: Database,
    private readonly logger: Logger,
    private readonly pollMs = 1000,
    private readonly telemetry?: Telemetry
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
        const published = await this.audienceWithRetries(events, this.last);
        // A reset while this round read the old journal: the next tick starts on the new one.
        if (generation !== this.generation) return;
        this.last = events[events.length - 1]!.position;
        this.failures = 0;
        this.telemetry?.eventsPublished(published);
        for (const fn of this.listeners) {
          // One stream that fails to take a batch must not keep it from the others.
          try {
            fn(published);
          } catch (e) {
            this.logger.error("stream delivery failed", { error: (e as Error).name });
          }
        }
        if (events.length < 500) break;
      }
    } catch (e) {
      // The name only: a driver message can carry connection details.
      this.logger.error("event publishing failed", { error: (e as Error).name });
    } finally {
      this.busy = false;
    }
  }

  /**
   * The batch's audiences, retried over later rounds when working them out fails. A failure is
   * thrown (the round ends, the head stays) until it has happened maxAttempts rounds in a row at the
   * same head; then each event is tried alone and one that still fails becomes a dead letter, so one
   * bad event cannot stop live updates for everyone. Nothing is set aside while the database itself
   * is unreachable: that is an outage, and the rounds keep retrying until it is over.
   */
  private async audienceWithRetries(events: OutboxEvent[], head: number): Promise<Published[]> {
    try {
      return await this.withAudience(events);
    } catch (e) {
      if (this.failedAt !== head) {
        this.failedAt = head;
        this.failures = 0;
      }
      this.failures++;
      this.telemetry?.eventRetry((e as Error).name || "Error");
      if (this.failures < this.maxAttempts) throw e;
    }
    await this.db.query("SELECT 1"); // throws during an outage: keep retrying, set nothing aside
    const out: Published[] = [];
    for (const e of events) {
      try {
        out.push(...(await this.withAudience([e])));
      } catch (err) {
        // A dropped connection or a timeout says nothing about the event: end the round, retry later.
        if (isTransient(err)) throw err;
        await this.deadLetter(e, (err as Error).name || "Error");
        out.push({ ...e, audience: new Set<Audience>() });
      }
    }
    return out;
  }

  private async deadLetter(e: OutboxEvent, errorName: string): Promise<void> {
    const attempts = this.failures + 1;
    await this.db.query(
      `INSERT INTO outbox_dead_letters (position, event_id, topic, error_name, attempts)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (position) DO NOTHING`,
      [e.position, e.id, e.topic, errorName.slice(0, 100), attempts]
    );
    this.telemetry?.eventDeadLettered(e.topic, errorName);
    // Ids, topic and the error's name only: a payload or a driver message can carry personal data.
    this.logger.error("event dead-lettered", {
      eventId: e.id,
      position: e.position,
      topic: e.topic,
      error: errorName,
      attempts,
    });
  }

  /**
   * Who each event concerns. A dead letter concerns nobody: it is not worked out again, so a stream
   * resuming from an older cursor is not stopped by it either. Platform roles still see it.
   */
  private async withAudience(events: OutboxEvent[]): Promise<Published[]> {
    if (!events.length) return [];
    const { rows } = await this.db.query<{ p: string }>(
      "SELECT position::text AS p FROM outbox_dead_letters WHERE position = ANY($1::bigint[])",
      [events.map((e) => e.position)]
    );
    const dead = new Set(rows.map((r) => Number(r.p)));
    const who = await resolve(
      this.db,
      events.filter((e) => !dead.has(e.position))
    );
    return events.map((e) => ({
      ...e,
      audience: dead.has(e.position)
        ? new Set<Audience>()
        : (who.get(`${e.aggregateType}:${e.aggregateId}`) ?? new Set<Audience>()),
    }));
  }
}
