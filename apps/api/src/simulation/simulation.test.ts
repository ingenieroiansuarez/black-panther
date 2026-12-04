import { ACTOR } from "@bp/api-client";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db, { simulation: true })).base);
const as = async (actor: string) => {
  const token = await api.signIn(actor);
  return (method: string, path: string, body?: unknown) =>
    api.call(method, path, { token, ...(body !== undefined ? { body } : {}) });
};

describe("the development simulation (/v1/sim)", () => {
  it("does not exist unless the API runs with SIMULATION=1, except reading the clock", async () => {
    const plain = client((await startApi(await demoDatabase())).base);
    const token = await plain.signIn(ACTOR.orgAdmin);
    // The apps check chosen dates against the clock on any API: here it is the wall clock.
    const wall = await plain.call("GET", "/sim/clock", { token });
    expect(wall.status).toBe(200);
    expect(wall.body.data.offsetMinutes).toBe(0);
    expect(Math.abs(Date.parse(wall.body.data.now) - Date.now())).toBeLessThan(60_000);
    expect((await plain.call("POST", "/sim/clock/advance", { token, body: { minutes: 5 } })).status).toBe(
      404
    );
    expect((await plain.call("POST", "/sim/reset", { token })).status).toBe(404);
  });

  it("belongs to sim.control; anyone signed in reads the clock", async () => {
    expect((await api.call("GET", "/sim/clock")).status).toBe(401);
    const customer = await as(ACTOR.customerA);
    expect((await customer("GET", "/sim/clock")).body.data).toMatchObject({ offsetMinutes: 0 });
    for (const who of [ACTOR.customerA, ACTOR.driverA, ACTOR.partnerHarbor]) {
      const call = await as(who);
      expect((await call("POST", "/sim/clock/advance", { minutes: 5 })).status, who).toBe(403);
      expect((await call("POST", "/sim/faults", { kind: "STOCK_DROP" })).status, who).toBe(403);
      expect((await call("POST", "/sim/demo-orders", { kind: "DELIVERY" })).status, who).toBe(403);
      expect((await call("POST", "/sim/reset")).status, who).toBe(403);
    }
    const admin = await as(ACTOR.orgAdmin);
    expect((await admin("POST", "/sim/clock/advance", { minutes: 0 })).status).toBe(422);
    expect((await admin("POST", "/sim/faults", { kind: "EVERYTHING" })).status).toBe(422);
  });

  it("moving the clock expires a booking nobody answered before its start", async () => {
    const admin = await as(ACTOR.orgAdmin);
    const [order] = (await admin("POST", "/sim/demo-orders", { kind: "BARTENDER" })).body.data;
    const customer = await as(ACTOR.customerA);
    const before = (await customer("GET", `/orders/${order.id}/bookings`)).body.data;
    expect(before.map((b: { state: string }) => b.state)).toEqual(["PENDING_ACCEPTANCE"]);
    const moved = (await admin("POST", "/sim/clock/advance", { minutes: 180 })).body.data;
    expect(moved.offsetMinutes).toBe(180);
    expect(Date.parse(moved.now)).toBeGreaterThan(Date.now() + 179 * 60_000);
    const after = (await customer("GET", `/orders/${order.id}/bookings`)).body.data;
    expect(after.map((b: { state: string }) => b.state)).toEqual(["EXPIRED"]);
  });

  it("a timeout fault fails the next product request before anything runs, once", async () => {
    const admin = await as(ACTOR.orgAdmin);
    const customer = await as(ACTOR.customerA);
    expect((await admin("POST", "/sim/faults", { kind: "NEXT_REQUEST_TIMEOUT" })).status).toBe(204);
    // The simulation's own routes never consume it.
    expect((await customer("GET", "/sim/clock")).status).toBe(200);
    const failed = await customer("POST", "/tickets", { orderId: null, message: "Hello" });
    expect(failed.status).toBe(503);
    expect(failed.body.error?.code).toBe("DEPENDENCY_UNAVAILABLE");
    expect((await customer("GET", "/tickets")).body.data).toEqual([]);
    expect((await customer("POST", "/tickets", { orderId: null, message: "Hello" })).status).toBe(200);
  });

  it("a reset brings back the demo world and ends every session", async () => {
    const admin = await as(ACTOR.orgAdmin);
    const customer = await as(ACTOR.customerA);
    await admin("POST", "/sim/demo-orders", { kind: "DELIVERY" });
    expect((await customer("GET", "/orders")).body.data.length).toBeGreaterThan(0);
    expect((await admin("POST", "/sim/reset")).status).toBe(204);
    expect((await customer("GET", "/orders")).status).toBe(401);
    const again = await as(ACTOR.customerA);
    expect((await again("GET", "/orders")).body.data).toEqual([]);
    expect((await again("GET", "/tickets")).body.data).toEqual([]);
    expect((await again("GET", "/sim/clock")).body.data.offsetMinutes).toBe(0);
  });
});
