import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ACTOR, ITEM } from "@bp/api-client";
import { client, demoDatabase, startApi } from "../testing";
import { percentile, runLoadSmoke } from "./load-smoke";

const db = await demoDatabase();
const opts = (base: string) => ({
  base,
  browsers: 3,
  durationMs: 1_500,
  checkouts: 2,
  maxRequests: 400,
  customerId: ACTOR.customerA,
  itemId: ITEM.tonic,
  budget: { p95Ms: 2_000, errorRate: 0.01 },
});

describe("load smoke (ADR-035)", () => {
  it("browses and checks out with no errors inside the budget, and reports every step", async () => {
    const { base } = await startApi(db, { rateLimits: { perMinute: 100_000, signInPerMinute: 1_000 } });
    const r = await runLoadSmoke(opts(base));
    expect(r.verdict).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.errors).toBe(0);
    expect(r.orders).toBe(2);
    expect(r.requests).toBeLessThanOrEqual(400 + 3 + 1); // the cap, give or take requests in flight
    for (const step of ["catalog.list", "catalog.item", "catalog.search", "cart.read", "checkout.confirm"])
      expect(r.steps[step]?.count, step).toBeGreaterThan(0);
    // The smoke's orders are in the database, through the real checkout.
    const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM orders WHERE user_id = $1", [
      ACTOR.customerA,
    ]);
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(2);
  });

  it("fails when the API refuses it, and stops at the request cap", async () => {
    const { base } = await startApi(db, { rateLimits: { perMinute: 30, signInPerMinute: 30 } });
    const r = await runLoadSmoke({ ...opts(base), checkouts: 0, maxRequests: 60 });
    expect(r.passed).toBe(false);
    expect(r.rateLimited).toBeGreaterThan(0);
    expect(r.verdict.join(" ")).toMatch(/error rate/);
    expect(r.requests).toBeLessThanOrEqual(60 + 3 + 1);
    expect(r.failures.every((f) => Object.keys(f).sort().join() === "status,step")).toBe(true);
  });

  it("asks for the access code like the apps do", async () => {
    const { base } = await startApi(db, { demoAccessCode: "smoke-code-123" });
    const without = await runLoadSmoke({ ...opts(base), durationMs: 300, checkouts: 0 });
    expect(without.passed).toBe(false);
    expect(without.verdict).toContain("no shopper got past sign-in");
    const withCode = await runLoadSmoke({ ...opts(base), durationMs: 300, accessCode: "smoke-code-123" });
    expect(withCode.steps["catalog.list"]?.count).toBeGreaterThan(0);
  });

  it("paces requests so one address stays under the API's rate limit", async () => {
    // 40 a minute allowed; at 10 a second for one second the smoke sends about 10, never a 429.
    const { base } = await startApi(db, { rateLimits: { perMinute: 40, signInPerMinute: 40 } });
    const t0 = Date.now();
    const r = await runLoadSmoke({ ...opts(base), checkouts: 0, durationMs: 1_000, ratePerSecond: 10 });
    expect(r.rateLimited).toBe(0);
    expect(r.errors).toBe(0);
    // 10 a second: n requests take at least (n - 1) / 10 seconds.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(((r.requests - 1) / 10) * 1000 - 50);
    expect(r.requests).toBeLessThanOrEqual(15);
  });

  it("never buys or removes what a person left in the cart", async () => {
    const { base } = await startApi(db);
    const api = client(base);
    const token = await api.signIn(ACTOR.customerA);
    await api.call("POST", "/cart/lines", { token, body: { itemId: ITEM.tonic, quantity: 3 } });
    const ordersBefore = await db.query("SELECT 1 FROM orders WHERE user_id = $1", [ACTOR.customerA]);
    const r = await runLoadSmoke({ ...opts(base), durationMs: 500 });
    expect(r.passed).toBe(false);
    expect(r.verdict).toContain("the buyer stopped: the cart already held the smoke's item");
    expect(r.orders).toBe(0);
    const cart = (await api.call("GET", "/cart", { token })).body.data;
    const line = cart.lines.find((l: { itemId: string }) => l.itemId === ITEM.tonic);
    expect(line?.quantity).toBe(3);
    const ordersAfter = await db.query("SELECT 1 FROM orders WHERE user_id = $1", [ACTOR.customerA]);
    expect(ordersAfter.rowCount).toBe(ordersBefore.rowCount);
    await api.call("DELETE", `/cart/lines/${line.id}`, { token });
  });

  it("cancels a request that stalls, counts it as an error and ends on time", async () => {
    // Accepts every request and never answers.
    const stall = createServer(() => undefined);
    await new Promise<void>((r) => stall.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(stall.address() as AddressInfo).port}/v1`;
    try {
      const t0 = Date.now();
      const r = await runLoadSmoke({ ...opts(base), durationMs: 200, requestTimeoutMs: 300 });
      expect(Date.now() - t0).toBeLessThan(3_000);
      expect(r.passed).toBe(false);
      expect(r.errors).toBe(r.requests);
      expect(r.failures.every((f) => f.status === 0)).toBe(true);
    } finally {
      stall.closeAllConnections();
      stall.close();
    }
  });

  it("uses nearest-rank percentiles", () => {
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([], 95)).toBe(0);
  });
});
