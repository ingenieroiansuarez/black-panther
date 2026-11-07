import { migratedDatabase } from "../testing";
import { appendEvent, drainOutbox, eventsAfter, type OutboxEvent } from "./outbox";

const db = await migratedDatabase();
const event = (aggregateId: string) => ({
  topic: "order.updated",
  aggregateType: "Order",
  aggregateId,
  payload: { state: "ACCEPTED" },
  correlationId: "corr-0001",
});
const drainAll = async () => {
  while ((await drainOutbox(db, async () => undefined)) > 0);
};

describe("transactional outbox", () => {
  it("an event written in a rolled-back transaction never exists", async () => {
    await expect(
      db.tx(async (c) => {
        await appendEvent(c, event("ord-rolled-back"));
        throw new Error("the change failed");
      })
    ).rejects.toThrow();
    await drainAll();
    expect((await eventsAfter(db, 0)).find((e) => e.aggregateId === "ord-rolled-back")).toBeUndefined();
  });

  it("publishes events oldest first with increasing positions, and not twice", async () => {
    await db.tx(async (c) => {
      await appendEvent(c, event("ord-1"));
      await appendEvent(c, event("ord-2"));
    });
    const seen: OutboxEvent[] = [];
    expect(await drainOutbox(db, async (es) => void seen.push(...es))).toBeGreaterThanOrEqual(2);
    const one = seen.find((e) => e.aggregateId === "ord-1")!;
    const two = seen.find((e) => e.aggregateId === "ord-2")!;
    expect(one.position).toBeLessThan(two.position);
    expect(one).toMatchObject({
      topic: "order.updated",
      payload: { state: "ACCEPTED" },
      correlationId: "corr-0001",
    });
    expect(await drainOutbox(db, async () => undefined)).toBe(0);
  });

  it("keeps events unpublished when the handler fails, so the next drain retries them", async () => {
    await db.tx((c) => appendEvent(c, event("ord-retry")));
    await expect(
      drainOutbox(db, async () => {
        throw new Error("transport down");
      })
    ).rejects.toThrow("transport down");
    expect((await eventsAfter(db, 0)).find((e) => e.aggregateId === "ord-retry")).toBeUndefined();
    const seen: string[] = [];
    await drainOutbox(db, async (es) => void seen.push(...es.map((e) => e.aggregateId)));
    expect(seen).toContain("ord-retry");
  });

  it("publishers running at once never publish the same event", async () => {
    await db.tx(async (c) => {
      for (let i = 0; i < 20; i++) await appendEvent(c, event(`ord-par-${i}`));
    });
    const published: string[] = [];
    const slow = async (es: OutboxEvent[]) => {
      await new Promise((r) => setTimeout(r, 30));
      published.push(...es.map((e) => e.id));
    };
    for (let round = 0; round < 5; round++) {
      await Promise.all([drainOutbox(db, slow, 10), drainOutbox(db, slow, 10), drainOutbox(db, slow, 10)]);
    }
    expect(new Set(published).size).toBe(published.length);
    expect(published).toHaveLength(20);
  });

  it("a reader's cursor never skips an event whose transaction commits late", async () => {
    // Transaction A appends first (lower insertion order) but commits after B.
    const a = await db.pool.connect();
    await a.query("BEGIN");
    await appendEvent(a, event("ord-late"));
    await db.tx((c) => appendEvent(c, event("ord-early")));
    await drainAll();

    const before = await eventsAfter(db, 0);
    expect(before.map((e) => e.aggregateId)).toContain("ord-early");
    expect(before.map((e) => e.aggregateId)).not.toContain("ord-late");
    const cursor = before.at(-1)!.position;

    await a.query("COMMIT");
    a.release();
    await drainAll();
    const resumed = await eventsAfter(db, cursor);
    expect(resumed.map((e) => e.aggregateId)).toEqual(["ord-late"]);
  });

  it("a client resumes from its cursor", async () => {
    const all = await eventsAfter(db, 0);
    const cursor = all[1]!.position;
    const rest = await eventsAfter(db, cursor);
    expect(rest[0]!.position).toBeGreaterThan(cursor);
    expect(rest).toHaveLength(all.length - 2);
  });
});
