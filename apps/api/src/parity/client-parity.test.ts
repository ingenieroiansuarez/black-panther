import { ACTOR, ITEM } from "@bp/api-client";
import { AuditEvent } from "@bp/contracts";
import { apiBackend, memoryBackend, settle, simulatorBackend, type Backend } from "./backends";
import { normalize } from "./normalize";

/**
 * M6.6a: the rest of the client surface the apps call (addresses, who am I, the team, and the
 * development simulation's controls) answers the same on all three backends, so an app can switch to
 * the API by configuration alone.
 */
async function script(b: Backend) {
  const api = b.api;
  const admin = api.ops(ACTOR.orgAdmin);
  const t: Record<string, unknown> = {};
  t.me = await Promise.all(
    [ACTOR.partnerHarbor, ACTOR.driverA, ACTOR.support, ACTOR.orgAdmin].map((a) => settle(api.ops(a).me()))
  );
  t.harborTeam = await settle(api.ops(ACTOR.partnerHarbor).listTeam());
  t.driverTeam = await settle(api.ops(ACTOR.driverA).listTeam());
  t.addresses = await settle(api.listAddresses());
  t.added = await settle(
    api.addAddress({ label: "Office", line1: "2 Harbor Dr", city: "San Diego", postalCode: "92101" })
  );
  t.addressesAfter = await settle(api.listAddresses());

  // Commands that return nothing: the simulator's client answers null, the others undefined.
  const done = async (p: Promise<unknown>) => {
    const o = await settle(p);
    return "ok" in o ? { ok: true } : o;
  };
  const clock = async (p: Promise<{ offsetMinutes: number; now: string }>) => {
    const o = await settle(p);
    return "ok" in o ? { ok: o.ok.offsetMinutes } : o;
  };
  t.clock = await clock(api.sim.clock());
  t.driverMovesClock = await clock(api.ops(ACTOR.driverA).sim.advanceClock(30));
  t.badMinutes = await clock(admin.sim.advanceClock(0));
  t.advanced = await clock(admin.sim.advanceClock(90));
  t.clockAfter = await clock(api.sim.clock());

  t.driverDemo = await settle(api.ops(ACTOR.driverA).sim.placeDemoOrder("DELIVERY"));
  t.demo = await settle(admin.sim.placeDemoOrder("DELIVERY"));
  t.demoBartender = await settle(admin.sim.placeDemoOrder("BARTENDER"));
  // One checkout's orders share a timestamp; each backend breaks that tie its own way.
  t.orders = (await api.listOrders()).sort((x, y) =>
    `${x.createdAt}${x.providerId}`.localeCompare(`${y.createdAt}${y.providerId}`)
  );

  await api.addToCart(ITEM.tequila, 2);
  const cart = await api.getCart();
  const ids = cart.lines.map((l) => l.id);
  await admin.sim.injectFault("STOCK_DROP");
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: ids, mode: "COMBINED" },
    "key-stock-drop"
  );
  t.stockDrop = { state: cs.state, issues: cs.issues };
  t.getCheckout = await settle(api.getCheckout(cs.id));
  t.driverFault = await done(api.ops(ACTOR.driverA).sim.injectFault("NEXT_REQUEST_TIMEOUT"));
  await admin.sim.injectFault("NEXT_REQUEST_TIMEOUT");
  t.timedOut = await settle(api.listOrders());
  t.retried = (await settle(api.listOrders())) && "ok";

  t.driverReset = await done(api.ops(ACTOR.driverA).sim.reset());
  t.reset = await done(admin.sim.reset());
  // A fresh cart: the simulator reuses its seeded cart id after a reset, the API makes a new one.
  t.cartAfterReset = (await api.getCart()).lines;
  t.ordersAfterReset = await settle(api.listOrders());
  t.clockAfterReset = await clock(api.sim.clock());
  t.addressesAfterReset = await settle(api.listAddresses());
  // Last, since the in-app engine lets its customer do these and they change its world.
  t.customerAdvances = await settle(api.sim.advanceOrders());
  t.customerFault = await done(api.sim.injectFault("STOCK_DROP"));
  t.customerReset = await done(api.sim.reset());
  return normalize(t) as Record<string, unknown>;
}

/** In its private in-app world a customer app drives its own simulation; shared worlds refuse it. */
const PRIVATE_WORLD_ONLY = ["customerAdvances", "customerFault", "customerReset"];

describe("parity: the client surface and the simulation controls", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const [memory, simulator, onApi] = await Promise.all(backends.map(script));
    expect(simulator!.driverMovesClock).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(simulator!.customerReset).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory!.customerReset).toEqual({ ok: true });
    expect(simulator!.advanced).toEqual({ ok: 90 });
    expect(simulator!.timedOut).toEqual({ error: "DEPENDENCY_UNAVAILABLE" });
    expect(simulator!.stockDrop).toMatchObject({ state: "REQUIRES_ACTION" });
    expect(simulator!.clockAfterReset).toEqual({ ok: 0 });
    for (const key of Object.keys(simulator!)) {
      expect(onApi![key], `api: ${key}`).toEqual(simulator![key]);
      if (!PRIVATE_WORLD_ONLY.includes(key)) expect(memory![key], `memory: ${key}`).toEqual(simulator![key]);
    }
  });

  it("the API's journal reads as the engine's audit events", async () => {
    const { api } = await apiBackend();
    await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    const journal = AuditEvent.array().parse(await api.ops(ACTOR.support).listAudit(50));
    expect(journal.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(["sim.demo_order", "order.created"])
    );
    expect(journal[0]!.sequence).toBeGreaterThan(journal[journal.length - 1]!.sequence);
    await expect(api.ops(ACTOR.driverA).listAudit()).rejects.toMatchObject({ code: "FORBIDDEN_SCOPE" });
  });
});
