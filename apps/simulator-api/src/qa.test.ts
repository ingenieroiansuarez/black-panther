import { ACTOR } from "@bp/api-client";
import { describe, expect, it } from "vitest";
import { start } from "./testing";

/** Regressions from the M5 self-review (ADR-025). */
describe("shared world self-review", () => {
  it("a customer can't reset the world, inject faults or play other actors", async () => {
    const s = await start();
    const before = (await s.get("/v1/sim/state", ACTOR.orgAdmin)).body.data;
    for (const [method, args] of [
      ["reset", []],
      ["injectFault", ["STOCK_DROP"]],
      ["advanceOrders", []],
    ] as const) {
      const r = await s.rpc(ACTOR.customerA, "customer.sim", method, [...args]);
      expect(r.status, method).toBe(403);
    }
    // Reading the world's clock is allowed and changes nothing.
    const clock = await s.rpc(ACTOR.customerA, "customer.sim", "clock", []);
    expect(clock.status).toBe(200);
    expect(clock.body.data.now).toEqual(expect.any(String));
    await new Promise((r) => setTimeout(r, 20));
    expect((await s.get("/v1/sim/state", ACTOR.orgAdmin)).body.data.generation).toBe(before.generation);
  });

  it("replay survives a malformed command the live world refused", async () => {
    const s = await start();
    const bad = await s.rpc(ACTOR.customerA, "customer", "openTicket", [{ message: 42 }]);
    expect(bad.status).toBe(422);
    const r = await s.post("/v1/sim/replay", ACTOR.orgAdmin);
    expect(r.status).toBe(200);
    expect(r.body.data.matchesLive).toBe(true);
  });

  it("a scenario refuses a seed that isn't a whole number", async () => {
    const s = await start();
    const r = await s.post("/v1/sim/scenarios/E2E-001/run", ACTOR.orgAdmin, { seed: 1.5 });
    expect(r.status).toBe(422);
  });
});
