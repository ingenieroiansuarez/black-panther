import { randomUUID } from "node:crypto";
import type { Database } from "../db/database";
import { migratedDatabase } from "../testing";
import { EventHub, isTransient, type Published } from "./event-hub";
import { Logger } from "./logger";
import { appendEvent } from "./outbox";

const db = await migratedDatabase();
const event = () => ({
  topic: "catalog.listing_updated",
  aggregateType: "CatalogItem",
  aggregateId: randomUUID(),
  payload: {},
  correlationId: "corr-hub",
});

describe("event hub", () => {
  it("after a reset, what is committed before the next round still reaches the streams", async () => {
    const hub = new EventHub(db, new Logger(), 60_000);
    const heard: Published[] = [];
    hub.subscribe((batch) => heard.push(...batch));
    await appendEvent(db, event());
    await hub.tick(); // the first round only finds where the journal ends
    expect(heard).toEqual([]);

    // The development simulation's reset: the journal starts over from position 1.
    await db.query("TRUNCATE outbox, outbox_dead_letters RESTART IDENTITY");
    let ended = 0;
    hub.onReset(() => ended++);
    hub.reset();
    expect(ended).toBe(1);
    const fresh = event();
    await appendEvent(db, fresh);
    await hub.tick();
    expect(heard.map((e) => e.aggregateId)).toEqual([fresh.aggregateId]);
    expect(hub.head).toBe(heard[0]!.position);
    hub.stop();
  });

  it("a round that read the old journal does not move the head past a reset", async () => {
    const hub = new EventHub(db, new Logger(), 60_000);
    await hub.tick();
    for (let i = 0; i < 3; i++) await appendEvent(db, event());
    const heard: Published[] = [];
    // Reset as soon as the round hands out the old journal's events.
    hub.subscribe((batch) => {
      heard.push(...batch);
    });
    const round = hub.tick();
    await db.query("TRUNCATE outbox, outbox_dead_letters RESTART IDENTITY");
    hub.reset();
    await round;
    heard.length = 0;
    const fresh = event();
    await appendEvent(db, fresh);
    await hub.tick();
    expect(heard.map((e) => e.aggregateId)).toEqual([fresh.aggregateId]);
    hub.stop();
  });

  describe("bounded retries and dead letters (ADR-033)", () => {
    /** The database, except that working out the audience of the poisoned order always fails. */
    const poisoned = (poison: Set<string>, opts: { down?: () => boolean } = {}) => {
      const flaky = Object.create(db) as Database;
      flaky.query = ((sql: string, params?: unknown[]) => {
        // An outage that starts mid-round: the round's first reads worked, what follows does not.
        if (opts.down?.() && (sql.includes("= ANY(") || sql === "SELECT 1"))
          return Promise.reject(
            Object.assign(new Error("connect ECONNREFUSED 10.0.0.1"), { name: "ConnectionError" })
          );
        const ids = Array.isArray(params?.[0]) ? (params[0] as string[]) : [];
        if (sql.includes("FROM orders WHERE id = ANY") && ids.some((id) => poison.has(id)))
          return Promise.reject(Object.assign(new Error("secret detail"), { name: "PoisonError" }));
        return db.query(sql, params);
      }) as Database["query"];
      return flaky;
    };
    const orderEvent = (id = randomUUID()) => ({
      topic: "order.updated",
      aggregateType: "Order",
      aggregateId: id,
      payload: {},
      correlationId: "corr-dlq",
    });
    const deadLetters = async () =>
      (
        await db.query<{ event_id: string; topic: string; error_name: string; attempts: number }>(
          "SELECT event_id, topic, error_name, attempts FROM outbox_dead_letters ORDER BY position"
        )
      ).rows;

    it("retries a failing batch, then sets the bad event aside and the rest still reach the streams", async () => {
      await db.query("DELETE FROM outbox_dead_letters");
      const bad = randomUUID();
      const logs: { message: string; fields: Record<string, unknown> }[] = [];
      const logger = new Logger();
      logger.error = (message: string, fields: Record<string, unknown> = {}) =>
        void logs.push({ message, fields });
      const hub = new EventHub(poisoned(new Set([bad])), logger, 60_000);
      await hub.tick();
      const heard: Published[] = [];
      hub.subscribe((batch) => heard.push(...batch));
      const before = event();
      await appendEvent(db, before);
      const poison = await appendEvent(db, orderEvent(bad));
      const after = event();
      await appendEvent(db, after);

      // Rounds 1 and 2 fail and keep the head where it was: nothing is skipped yet.
      await hub.tick();
      await hub.tick();
      expect(heard).toEqual([]);
      expect(await deadLetters()).toEqual([]);

      // Round 3: the events are tried one by one; only the poisoned one is set aside.
      await hub.tick();
      expect(heard.map((e) => e.aggregateId)).toEqual([before.aggregateId, bad, after.aggregateId]);
      expect([...heard[1]!.audience]).toEqual([]);
      expect([...heard[0]!.audience]).toEqual(["all"]);
      expect(await deadLetters()).toEqual([
        { event_id: poison.id, topic: "order.updated", error_name: "PoisonError", attempts: 4 },
      ]);
      // The log names the event and the error, never the error's message.
      const dead = logs.find((l) => l.message === "event dead-lettered")!;
      expect(dead.fields).toMatchObject({ eventId: poison.id, error: "PoisonError", attempts: 4 });
      expect(JSON.stringify(logs)).not.toContain("secret detail");

      // Live updates go on; a stream resuming from before the dead letter is not stopped by it.
      const next = event();
      await appendEvent(db, next);
      await hub.tick();
      expect(heard.at(-1)!.aggregateId).toBe(next.aggregateId);
      const replay = await hub.after(heard[0]!.position - 1);
      expect(replay.map((e) => e.aggregateId)).toEqual([
        before.aggregateId,
        bad,
        after.aggregateId,
        next.aggregateId,
      ]);
      hub.stop();
    });

    it("a dropped connection while trying events one by one sets nothing aside", async () => {
      await db.query("DELETE FROM outbox_dead_letters");
      const id = randomUUID();
      let dropping = true;
      const flaky = Object.create(db) as Database;
      flaky.query = ((sql: string, params?: unknown[]) => {
        const ids = Array.isArray(params?.[0]) ? (params[0] as string[]) : [];
        if (dropping && sql.includes("FROM orders WHERE id = ANY") && ids.includes(id))
          return Promise.reject(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
        return db.query(sql, params);
      }) as Database["query"];
      const hub = new EventHub(flaky, new Logger(), 60_000);
      await hub.tick();
      const heard: Published[] = [];
      hub.subscribe((batch) => heard.push(...batch));
      await appendEvent(db, orderEvent(id));
      for (let i = 0; i < 5; i++) await hub.tick();
      expect(heard).toEqual([]);
      expect(await deadLetters()).toEqual([]);
      dropping = false;
      await hub.tick();
      expect(heard.map((x) => x.aggregateId)).toEqual([id]);
      hub.stop();
    });

    it("tells transient database errors from event-specific ones", () => {
      expect(isTransient(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe(true);
      expect(isTransient(Object.assign(new Error("x"), { code: "57P01" }))).toBe(true);
      expect(isTransient(Object.assign(new Error("x"), { code: "08006" }))).toBe(true);
      expect(isTransient(new Error("Connection terminated unexpectedly"))).toBe(true);
      expect(isTransient(Object.assign(new Error("x"), { code: "22P02" }))).toBe(false);
      expect(isTransient(new Error("boom"))).toBe(false);
    });

    it("sets nothing aside while the database is unreachable: the head waits for it to come back", async () => {
      await db.query("DELETE FROM outbox_dead_letters");
      let down = false;
      const hub = new EventHub(poisoned(new Set(), { down: () => down }), new Logger(), 60_000);
      await hub.tick();
      const heard: Published[] = [];
      hub.subscribe((batch) => heard.push(...batch));
      const e = orderEvent();
      await appendEvent(db, e);
      down = true;
      for (let i = 0; i < 6; i++) await hub.tick();
      down = false;
      expect(heard).toEqual([]);
      await hub.tick();
      expect(heard.map((x) => x.aggregateId)).toEqual([e.aggregateId]);
      expect(await deadLetters()).toEqual([]);
      hub.stop();
    });

    it("a failure that clears before the last attempt sets nothing aside", async () => {
      await db.query("DELETE FROM outbox_dead_letters");
      const id = randomUUID();
      const poison = new Set([id]);
      const hub = new EventHub(poisoned(poison), new Logger(), 60_000);
      await hub.tick();
      const heard: Published[] = [];
      hub.subscribe((batch) => heard.push(...batch));
      await appendEvent(db, orderEvent(id));
      await hub.tick();
      await hub.tick();
      poison.clear();
      await hub.tick();
      expect(heard.map((x) => x.aggregateId)).toEqual([id]);
      expect(await deadLetters()).toEqual([]);
      hub.stop();
    });

    it("one stream that throws does not keep the batch from the others", async () => {
      const hub = new EventHub(db, new Logger(), 60_000);
      await hub.tick();
      const heard: Published[] = [];
      hub.subscribe(() => {
        throw new Error("socket closed");
      });
      hub.subscribe((batch) => heard.push(...batch));
      const e = event();
      await appendEvent(db, e);
      await hub.tick();
      expect(heard.map((x) => x.aggregateId)).toEqual([e.aggregateId]);
      hub.stop();
    });
  });
});
