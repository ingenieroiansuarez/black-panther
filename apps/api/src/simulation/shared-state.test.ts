/* eslint-disable @typescript-eslint/no-explicit-any -- SSE frames are inspected loosely in tests. */
import { ACTOR } from "@bp/api-client";
import { client, demoDatabase, startApi } from "../testing";

/**
 * ADR-031: serverless hosting runs several short-lived API instances over one database. The
 * simulation's clock and faults, and the journal's resets, must look the same from every instance.
 */
const db = await demoDatabase();
const oneApi = await startApi(db, { simulation: true, eventPollMs: 25 });
const one = client(oneApi.base);
const twoApi = await startApi(db, {
  simulation: true,
  eventPollMs: 25,
  serverless: { streamMaxMs: 400 },
});
const two = client(twoApi.base);

const as = async (api: typeof one, actor: string) => {
  const token = await api.signIn(actor);
  const call = (method: string, path: string, body?: unknown) =>
    api.call(method, path, { token, ...(body !== undefined ? { body } : {}) });
  return Object.assign(call, { token });
};

/** Reads /events/stream until the server ends it; resolves with the event names and the time it took. */
async function readUntilEnd(base: string, token: string, ms = 5000) {
  const started = Date.now();
  const res = await fetch(`${base}/events/stream`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(ms),
  });
  const text = await res.text();
  return {
    events: [...text.matchAll(/^event: (\w+)/gm)].map((m) => m[1]),
    ms: Date.now() - started,
  };
}

describe("the simulation shared by several API instances (ADR-031)", () => {
  it("moving the clock on one instance moves it on the others", async () => {
    const admin = await as(one, ACTOR.orgAdmin);
    const customer = await as(two, ACTOR.customerA);
    expect((await admin("POST", "/sim/clock/advance", { minutes: 90 })).body.data.offsetMinutes).toBe(90);
    const seen = (await customer("GET", "/sim/clock")).body.data;
    expect(seen.offsetMinutes).toBe(90);
    expect(Date.parse(seen.now)).toBeGreaterThan(Date.now() + 89 * 60_000);
  });

  it("a fault injected through one instance is consumed once, by whichever instance comes next", async () => {
    const admin = await as(one, ACTOR.orgAdmin);
    const onTwo = await as(two, ACTOR.customerA);
    const onOne = await as(one, ACTOR.customerA);
    expect((await admin("POST", "/sim/faults", { kind: "NEXT_REQUEST_TIMEOUT" })).status).toBe(204);
    const results = await Promise.all([onTwo("GET", "/tickets"), onOne("GET", "/tickets")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 503]);
    expect((await onTwo("GET", "/tickets")).status).toBe(200);
  });

  it("a reset on one instance ends the live streams open on another", async () => {
    // The stream is on the instance without a time limit: only noticing the reset can end it.
    const admin = await as(two, ACTOR.orgAdmin);
    const watcher = await as(one, ACTOR.orgAdmin);
    const stream = readUntilEnd(oneApi.base, watcher.token);
    await new Promise((r) => setTimeout(r, 100));
    expect((await admin("POST", "/sim/reset")).status).toBe(204);
    const { events, ms } = await stream;
    expect(events[0]).toBe("hello");
    expect(ms).toBeLessThan(3000);
    // The new world starts on the wall clock for every instance.
    const again = await as(two, ACTOR.customerA);
    expect((await again("GET", "/sim/clock")).body.data.offsetMinutes).toBe(0);
  });

  it("a serverless instance ends a live stream before the host's limit, so the client reconnects", async () => {
    const watcher = await as(two, ACTOR.customerA);
    const { events, ms } = await readUntilEnd(twoApi.base, watcher.token);
    expect(events).toEqual(["hello"]);
    expect(ms).toBeGreaterThanOrEqual(350);
    expect(ms).toBeLessThan(3000);
  });
});
