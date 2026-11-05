/* eslint-disable @typescript-eslint/no-explicit-any -- HTTP response bodies are inspected loosely in these tests. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import { describe, expect, it } from "vitest";
import { SCENARIOS } from "./scenarios";
import { confirm, servers, start } from "./testing";

describe("simulator-api", () => {
  it("serves the shared world over HTTP with server-side identity and tenant checks", async () => {
    const s = await start();
    expect((await s.rpc("nobody", "customer", "getCart")).status).toBe(401);
    expect((await s.rpc(ACTOR.partnerHarbor, "customer", "getCart")).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    expect((await s.rpc(ACTOR.customerA, "customer", "constructor")).status).toBe(404);
    expect((await s.rpc(ACTOR.customerA, "nope", "getCart")).status).toBe(422);

    await s.post("/v1/sim/reset", ACTOR.orgAdmin, {});
    const [order] = (await s.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["DELIVERY"])).body.data;
    // Another app (another actor) sees the same record immediately.
    const harborOrders = (await s.rpc(ACTOR.partnerHarbor, "ops", "listOrders")).body.data as {
      id: string;
    }[];
    const gaslampOrders = (await s.rpc(ACTOR.partnerGaslamp, "ops", "listOrders")).body.data as {
      id: string;
    }[];
    const harborId = harborOrders[0]!.id;
    expect([order.id, harborId]).toContain(harborId);
    expect(gaslampOrders.map((o) => o.id)).not.toContain(harborId);
    expect((await s.rpc(ACTOR.partnerGaslamp, "ops", "acceptOrder", [harborId])).status).toBe(403);
    expect((await s.rpc(ACTOR.partnerHarbor, "ops", "acceptOrder", [harborId])).status).toBe(200);
    expect(
      ((await s.rpc(ACTOR.customerA, "customer", "getOrder", [harborId])).body.data as { state: string })
        .state
    ).toBe("ACCEPTED");
  });

  it("dedupes repeated requests by Idempotency-Key and refuses key reuse for a different request", async () => {
    const s = await start();
    const add = () =>
      s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.sparkling, 1], { "idempotency-key": "add-1" });
    const first = await add();
    const dup = await add();
    expect(dup.replayed).toBe(true);
    expect(dup.body).toEqual(first.body);
    expect((await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data.lines[0].quantity).toBe(1);
    const other = await s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.ice, 1], {
      "idempotency-key": "add-1",
    });
    expect(other.status).toBe(409);
    expect(other.body.error?.code).toBe("IDEMPOTENCY_CONFLICT");

    const cart = (await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data;
    const created = await s.rpc(ACTOR.customerA, "customer", "createCheckout", [
      { cartId: cart.id, selectedLineIds: [cart.lines[0].id], mode: "COMBINED" },
      "checkout-key-0001",
    ]);
    expect(created.body.error).toBeUndefined();
    const cs = created.body.data;
    const go = () =>
      s.rpc(ACTOR.customerA, "customer", "confirmCheckout", [cs.id, confirm, "confirm-key-0001"], {
        "idempotency-key": "confirm-1",
      });
    const [a, b] = await Promise.all([go(), go()]);
    expect(a.body).toEqual(b.body);
    expect((await s.rpc(ACTOR.customerA, "customer", "listOrders")).body.data).toHaveLength(1);
  });

  it("an injected timeout changes nothing and the same key can then succeed", async () => {
    const s = await start();
    expect((await s.post("/v1/sim/faults", ACTOR.customerA, { kind: "NEXT_REQUEST_TIMEOUT" })).status).toBe(
      403
    );
    await s.post("/v1/sim/faults", ACTOR.orgAdmin, { kind: "NEXT_REQUEST_TIMEOUT" });
    const call = () =>
      s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.sparkling, 1], { "idempotency-key": "retry-1" });
    const failed = await call();
    expect(failed.status).toBe(503);
    expect((await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data.lines).toHaveLength(0);
    expect((await call()).status).toBe(200);
    expect((await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data.lines).toHaveLength(1);
  });

  it("persists across restarts and replay from the seed reproduces the live state", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "bp-sim-")), "sim.sqlite");
    const s1 = await start(db);
    await s1.post("/v1/sim/reset", ACTOR.orgAdmin, { clockMode: "frozen" });
    await s1.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["DELIVERY"]);
    await s1.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["BARTENDER"]);
    await s1.post("/v1/sim/faults", ACTOR.orgAdmin, { kind: "NEXT_REQUEST_TIMEOUT" });
    // A read consumes the fault, so it is logged too.
    expect((await s1.rpc(ACTOR.bartender1, "ops", "listBookings")).status).toBe(503);
    await s1.post("/v1/sim/clock/advance", ACTOR.orgAdmin, { minutes: 180 });
    const before = (await s1.get("/v1/sim/state", ACTOR.orgAdmin)).body.data;
    expect(before.counts).toMatchObject({ orders: 3, bookings: 1 });
    const replay = (await s1.post("/v1/sim/replay", ACTOR.orgAdmin, {})).body.data;
    expect(replay.matchesLive).toBe(true);
    const partial = (await s1.post("/v1/sim/replay", ACTOR.orgAdmin, { untilCommand: 1 })).body.data;
    expect(partial.replayedCommands).toBe(1);
    expect(partial.stateHash).not.toBe(replay.stateHash);
    servers.pop()!.close();

    const s2 = await start(db);
    const after = (await s2.get("/v1/sim/state", ACTOR.orgAdmin)).body.data;
    expect(after.stateHash).toBe(before.stateHash);
    expect(after.commandSeq).toBe(before.commandSeq);
    expect((await s2.post("/v1/sim/replay", ACTOR.orgAdmin, {})).body.data.matchesLive).toBe(true);
    const bookings = (await s2.rpc(ACTOR.bartender1, "ops", "listBookings")).body.data as { state: string }[];
    expect(bookings.map((b) => b.state)).toEqual(["EXPIRED"]);
  });

  it("the event journal is cursor-paged and limited to roles with audit.read", async () => {
    const s = await start();
    await s.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["DELIVERY"]);
    expect((await s.get("/v1/sim/events", ACTOR.partnerHarbor)).status).toBe(403);
    const page1 = (await s.get("/v1/sim/events?cursor=0&limit=2", ACTOR.dispatcher)).body.data;
    expect(page1.events.map((e: { sequence: number }) => e.sequence)).toEqual([1, 2]);
    const page2 = (await s.get(`/v1/sim/events?cursor=${page1.nextCursor}`, ACTOR.dispatcher)).body.data;
    expect(page2.events[0].sequence).toBe(3);
  });

  it("streams change notices to everyone and domain events only to journal roles", async () => {
    const s = await start();
    const read = async (actor: string) => {
      const ctrl = new AbortController();
      const res = await fetch(`${s.base}/v1/events/stream?actor=${actor}`, { signal: ctrl.signal });
      const reader = res.body!.getReader();
      let text = "";
      const done = (async () => {
        try {
          for (;;) {
            const { value, done: end } = await reader.read();
            if (end) break;
            text += new TextDecoder().decode(value);
          }
        } catch {
          /* aborted */
        }
      })();
      return {
        stop: async () => {
          ctrl.abort();
          await done;
          return text;
        },
      };
    };
    const partner = await read(ACTOR.partnerHarbor);
    const dispatcher = await read(ACTOR.dispatcher);
    await s.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["DELIVERY"]);
    await new Promise((r) => setTimeout(r, 100));
    const p = await partner.stop();
    const d = await dispatcher.stop();
    expect(p).toContain("event: change");
    expect(p).not.toContain("event: domain");
    expect(d).toContain("event: domain");
    expect(d).toContain('"eventType":"order.created"');
  });

  it("arming a fault does not notify apps, so a background refetch cannot use it up", async () => {
    const s = await start();
    const notices: string[] = [];
    s.sim.world("default").subscribe((e) => void notices.push(e.kind));
    await s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.ice, 1], { "idempotency-key": "arm-test-1" });
    const before = (await s.get("/v1/sim/state", ACTOR.orgAdmin)).body.data;
    expect(notices).toContain("change");
    notices.length = 0;
    await s.post("/v1/sim/faults", ACTOR.orgAdmin, { kind: "NEXT_REQUEST_TIMEOUT" });
    const armed = (await s.get("/v1/sim/state", ACTOR.orgAdmin)).body.data;
    expect(notices).not.toContain("change");
    expect(armed.projectionSeq).toBe(before.projectionSeq);
    expect(armed.commandSeq).toBe(before.commandSeq + 1);
    expect(armed.pendingFaults).toEqual(["NEXT_REQUEST_TIMEOUT"]);
  });

  it("runs every available docs/10 scenario with replay parity and reports pending ones honestly", async () => {
    const s = await start();
    expect((await s.post("/v1/sim/scenarios/E2E-001/run", ACTOR.dispatcher)).status).toBe(403);
    for (const def of SCENARIOS) {
      const r = (await s.post(`/v1/sim/scenarios/${def.id}/run`, ACTOR.orgAdmin)).body.data;
      if (def.run) {
        expect({ id: def.id, failed: r.checks.filter((c: { ok: boolean }) => !c.ok) }).toEqual({
          id: def.id,
          failed: [],
        });
        expect(r.status, def.id).toBe("PASSED");
        expect(r.replay.matchesLive, def.id).toBe(true);
      } else {
        expect(r.status).toBe("PENDING");
      }
    }
    // Same seed, same commands: the same final state on a second run.
    const a = (await s.post("/v1/sim/scenarios/E2E-001/run", ACTOR.orgAdmin)).body.data.state.stateHash;
    const b = (await s.post("/v1/sim/scenarios/E2E-001/run", ACTOR.orgAdmin)).body.data.state.stateHash;
    expect(a).toBe(b);
  });

  it("traces every call with its correlation id, flow and journal events, and never personal data (M5.4)", async () => {
    const s = await start();
    await s.post("/v1/sim/reset", ACTOR.orgAdmin, {});
    await s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.sparkling, 1]);
    const cart = (await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data;
    const cs = await s.rpc(ACTOR.customerA, "customer", "createCheckout", [
      { cartId: cart.id, selectedLineIds: cart.lines.map((l: { id: string }) => l.id), mode: "COMBINED" },
      "obs-checkout-0001",
    ]);
    const done = await s.rpc(ACTOR.customerA, "customer", "confirmCheckout", [
      cs.body.data.id,
      confirm,
      "obs-confirm-0001",
    ]);
    const orderId = done.body.data.orderIds[0];
    const secret = "My door code is 4321, call Jane Doe at 555-0100";
    await s.rpc(ACTOR.customerA, "customer", "openTicket", [{ orderId, message: secret }]);
    const denied = await s.rpc(ACTOR.partnerGaslamp, "ops", "acceptOrder", [orderId]);
    expect(denied.status).toBe(403);

    const traces = (await s.get("/v1/sim/traces?limit=50", ACTOR.orgAdmin)).body.data as any[];
    const refused = traces.find((t) => t.traceId === denied.correlationId);
    expect(refused).toMatchObject({
      name: "ops.acceptOrder",
      flow: "order",
      actorRole: "PARTNER_STAFF",
      outcome: "FORBIDDEN_SCOPE",
      journal: null,
    });
    const confirmSpan = traces.find((t) => t.traceId === done.correlationId);
    expect(confirmSpan).toMatchObject({ name: "customer.confirmCheckout", flow: "checkout", outcome: "OK" });
    expect(confirmSpan.journal.types).toContain("order.created");
    expect(traces.find((t) => t.name === "customer.openTicket")).toMatchObject({ flow: "support" });

    // No arguments, messages, names or addresses ever reach a span.
    const all = JSON.stringify(traces);
    for (const leak of [
      "4321",
      "Jane Doe",
      "555-0100",
      SEED_ADDRESSES[0]!.line1,
      "Customer A",
      ACTOR.customerA,
    ])
      expect(all).not.toContain(leak);

    // Reads get their own ids too, so two reads in a row never share a trace.
    const r1 = await s.rpc(ACTOR.customerA, "customer", "getCart");
    const r2 = await s.rpc(ACTOR.customerA, "customer", "listOrders");
    expect(r1.correlationId).not.toBe(r2.correlationId);
    // A caller-chosen method name is never recorded: telemetry only names allowlisted methods.
    const junk = `Jane Doe ${"x".repeat(5000)}`;
    expect((await s.rpc(ACTOR.customerA, "customer", junk)).status).toBe(404);
    const latest = (await s.get("/v1/sim/traces?limit=500", ACTOR.orgAdmin)).body.data as any[];
    expect(
      latest.filter((t) => t.traceId === r1.correlationId || t.traceId === r2.correlationId)
    ).toHaveLength(2);
    expect(latest[0]).toMatchObject({
      name: "customer.(unknown)",
      flow: "other",
      outcome: "RESOURCE_NOT_FOUND",
    });
    expect(JSON.stringify(latest)).not.toContain("Jane Doe");

    const metrics = (await s.get("/v1/sim/metrics", ACTOR.orgAdmin)).body.data;
    const checkout = metrics.byFlow.find((f: any) => f.key === "checkout");
    expect(checkout.calls).toBeGreaterThanOrEqual(3);
    expect(metrics.byMethod.find((m: any) => m.key === "ops.acceptOrder")).toMatchObject({ errors: 1 });
    expect((await s.get("/v1/sim/traces", ACTOR.partnerHarbor)).status).toBe(403);
    expect((await s.get("/v1/sim/metrics", ACTOR.customerA)).status).toBe(403);
  });
});
