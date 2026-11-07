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

describe("transactional outbox", () => {
  it("an event written in a rolled-back transaction never exists", async () => {
    await expect(
      db.tx(async (c) => {
        await appendEvent(c, event("ord-rolled-back"));
        throw new Error("the change failed");
      })
    ).rejects.toThrow();
    const all = await eventsAfter(db, 0);
    expect(all.find((e) => e.aggregateId === "ord-rolled-back")).toBeUndefined();
  });

  it("drains events oldest first, marks them published, and does not publish them twice", async () => {
    await db.tx(async (c) => {
      await appendEvent(c, event("ord-1"));
      await appendEvent(c, event("ord-2"));
    });
    const seen: OutboxEvent[] = [];
    expect(await drainOutbox(db, async (es) => void seen.push(...es))).toBeGreaterThanOrEqual(2);
    const ids = seen.map((e) => e.aggregateId);
    expect(ids.indexOf("ord-1")).toBeLessThan(ids.indexOf("ord-2"));
    expect(seen[0]).toMatchObject({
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
    const seen: string[] = [];
    await drainOutbox(db, async (es) => void seen.push(...es.map((e) => e.aggregateId)));
    expect(seen).toContain("ord-retry");
  });

  it("two drainers running at once never publish the same event", async () => {
    await db.tx(async (c) => {
      for (let i = 0; i < 20; i++) await appendEvent(c, event(`ord-par-${i}`));
    });
    const published: string[] = [];
    const slow = async (es: OutboxEvent[]) => {
      await new Promise((r) => setTimeout(r, 30));
      published.push(...es.map((e) => e.id));
    };
    await Promise.all([drainOutbox(db, slow, 10), drainOutbox(db, slow, 10), drainOutbox(db, slow, 10)]);
    expect(new Set(published).size).toBe(published.length);
    expect(published).toHaveLength(20);
  });

  it("a client resumes from its cursor", async () => {
    const all = await eventsAfter(db, 0);
    const cursor = all[1]!.sequence;
    const rest = await eventsAfter(db, cursor);
    expect(rest[0]!.sequence).toBeGreaterThan(cursor);
    expect(rest).toHaveLength(all.length - 2);
  });
});
