import { randomUUID } from "node:crypto";
import { migratedDatabase } from "../testing";
import { EventHub, type Published } from "./event-hub";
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
    await db.query("TRUNCATE outbox RESTART IDENTITY");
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
    await db.query("TRUNCATE outbox RESTART IDENTITY");
    hub.reset();
    await round;
    heard.length = 0;
    const fresh = event();
    await appendEvent(db, fresh);
    await hub.tick();
    expect(heard.map((e) => e.aggregateId)).toEqual([fresh.aggregateId]);
    hub.stop();
  });
});
