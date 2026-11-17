import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, createMockApi, isApiError, stepOtherActors } from "./index";

const NOW = new Date("2026-11-05T20:00:00Z");

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (isApiError(e)) return e.code;
    throw e;
  }
  return "OK";
}

function world() {
  const api = createMockApi({ now: () => NOW });
  return {
    api,
    admin: api.ops(ACTOR.orgAdmin),
    harbor: api.ops(ACTOR.partnerHarbor),
    gaslamp: api.ops(ACTOR.partnerGaslamp),
    pro: api.ops(ACTOR.bartender1),
    dispatcher: api.ops(ACTOR.dispatcher),
    driverA: api.ops(ACTOR.driverA),
    driverB: api.ops(ACTOR.driverB),
    support: api.ops(ACTOR.support),
  };
}

describe("operations storyboard (M3)", () => {
  it("E2E-001: customer order → partner prep → dispatch → driver pickup → delivered, seen by the customer", async () => {
    const w = world();
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const rose = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;

    // Partner sees only its own order and works it through preparation
    const mine = await w.harbor.listOrders();
    expect(mine.map((o) => o.id)).toEqual([rose.id]);
    await w.harbor.acceptOrder(rose.id, rose.version);
    await w.harbor.startPreparing(rose.id);
    await w.harbor.markReady(rose.id);

    // Dispatcher offers it to Driver A, who accepts and runs the stops
    const [delivery] = await w.dispatcher.listDeliveries();
    expect(delivery!.state).toBe("UNASSIGNED");
    await w.dispatcher.offerDelivery(delivery!.id, ACTOR.driverA);
    const offers = await w.driverA.listDeliveries();
    expect(offers).toHaveLength(1);
    await w.driverA.acceptOffer(delivery!.id);
    await w.driverA.arriveAtPickup(delivery!.id);
    await w.driverA.confirmPickup(delivery!.id, "2 bottles sealed");
    expect((await w.api.getOrder(rose.id)).state).toBe("FULFILLING");
    await w.driverA.departPickup(delivery!.id);
    await w.driverA.arriveAtDropoff(delivery!.id);
    const done = await w.driverA.completeDelivery(delivery!.id, "SIM_PASSED", "Handed to recipient");
    expect(done.state).toBe("DELIVERED");
    expect(done.evidence.map((e) => e.kind)).toEqual(["PICKUP", "DROPOFF"]);

    // Customer app sees the outcome; the journal recorded every step in order
    expect((await w.api.getOrder(rose.id)).state).toBe("FULFILLED");
    const journal = await w.support.listAudit(200);
    const types = journal.map((e) => e.eventType).reverse();
    expect(types).toEqual(
      expect.arrayContaining([
        "order.created",
        "order.accepted",
        "delivery.unassigned",
        "delivery.offered",
        "delivery.assigned",
        "delivery.delivered",
        "order.fulfilled",
      ])
    );
    expect(journal.map((e) => e.sequence)).toEqual([...journal.map((e) => e.sequence)].sort((a, b) => b - a));
  });

  it("E2E-005: manual professional confirmation, calendar conflict and expiry", async () => {
    const w = world();
    await w.admin.sim.placeDemoOrder("BARTENDER");
    await w.admin.sim.placeDemoOrder("BARTENDER");
    const [b1, b2] = await w.pro.listBookings();
    expect(b1!.state).toBe("PENDING_ACCEPTANCE");
    expect(await code(w.harbor.listBookings())).toBe("FORBIDDEN_SCOPE");

    await w.pro.acceptBooking(b1!.id, b1!.version);
    // Same 4-hour window: the second request would double-book the professional.
    expect(await code(w.pro.acceptBooking(b2!.id))).toBe("BOOKING_CONFLICT");
    expect(await code(w.pro.declineBooking(b2!.id, "  "))).toBe("VALIDATION_FAILED");
    await w.pro.declineBooking(b2!.id, "Already booked that night");

    const orders = await w.api.listOrders();
    expect(orders.find((o) => o.id === b1!.orderId)!.state).toBe("ACCEPTED");
    expect(orders.find((o) => o.id === b2!.orderId)!.state).toBe("REJECTED");

    await w.pro.checkInBooking(b1!.id);
    await w.pro.startBooking(b1!.id);
    await w.pro.completeBooking(b1!.id);
    expect((await w.api.getOrder(b1!.orderId)).state).toBe("FULFILLED");

    // An unanswered request expires once its start time passes on the virtual clock.
    await w.admin.sim.placeDemoOrder("BARTENDER");
    const pending = (await w.pro.listBookings()).find((b) => b.state === "PENDING_ACCEPTANCE")!;
    await w.admin.sim.advanceClock(180);
    expect((await w.pro.listBookings()).find((b) => b.id === pending.id)!.state).toBe("EXPIRED");
    expect((await w.api.getOrder(pending.orderId)).state).toBe("REJECTED");
  });

  it("E2E-008: reassignment keeps the assignment history and moves the offer", async () => {
    const w = world();
    await w.driverB.setAvailability(true);
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const rose = orders.find((o) => o.providerId === orders[0]!.providerId)!;
    const partner = rose.lines[0]!.itemId === ITEM.sparkling ? w.harbor : w.gaslamp;
    await partner.acceptOrder(rose.id);
    await partner.startPreparing(rose.id);
    await partner.markReady(rose.id);
    const [d] = await w.dispatcher.listDeliveries();
    await w.dispatcher.offerDelivery(d!.id, ACTOR.driverA);
    await w.driverA.acceptOffer(d!.id);
    const re = await w.dispatcher.offerDelivery(d!.id, ACTOR.driverB);
    expect(re.state).toBe("UNASSIGNED");
    expect(re.assignments.map((a) => [a.revision, a.status])).toEqual([
      [1, "REVOKED"],
      [2, "OFFERED"],
    ]);
    // Driver A lost the job and can no longer act on it
    expect(await code(w.driverA.arriveAtPickup(d!.id))).toBe("FORBIDDEN_SCOPE");
    await w.driverB.acceptOffer(d!.id);
    expect((await w.driverB.arriveAtPickup(d!.id)).state).toBe("AT_PICKUP");
    // After pickup the delivery can no longer be reassigned
    await w.driverB.confirmPickup(d!.id, "ok");
    expect(await code(w.dispatcher.offerDelivery(d!.id, ACTOR.driverA))).toBe("INVALID_TRANSITION");
  });

  it("enforces roles, tenant boundaries and stale versions in the adapter", async () => {
    const w = world();
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const harborOrder = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    expect(await code(w.gaslamp.acceptOrder(harborOrder.id))).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.driverA.acceptOrder(harborOrder.id))).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.harbor.listAudit())).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.harbor.sim.advanceClock(10))).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.dispatcher.sim.reset())).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.api.ops("not-an-actor").me())).toBe("AUTH_REQUIRED");

    // Two staff tabs race: the second write with the old version is refused
    await w.harbor.acceptOrder(harborOrder.id, harborOrder.version);
    expect(await code(w.harbor.acceptOrder(harborOrder.id, harborOrder.version))).toBe("VERSION_CONFLICT");
    const [inv] = (await w.harbor.listInventory()).filter((i) => i.itemId === ITEM.sparkling);
    await w.harbor.adjustInventory(inv!.itemId, 12, inv!.version);
    expect(await code(w.harbor.adjustInventory(inv!.itemId, 30, inv!.version))).toBe("VERSION_CONFLICT");
    expect(await code(w.gaslamp.adjustInventory(inv!.itemId, 1, inv!.version + 1))).toBe("FORBIDDEN_SCOPE");
    expect((await w.api.getItem(ITEM.sparkling)).available).toBe(12);

    // Offline drivers cannot be offered work
    await w.harbor.startPreparing(harborOrder.id);
    await w.harbor.markReady(harborOrder.id);
    const [d] = await w.dispatcher.listDeliveries();
    expect(await code(w.dispatcher.offerDelivery(d!.id, ACTOR.driverB))).toBe("VALIDATION_FAILED");
  });

  it("failed recipient check and exceptions end in a return that restocks", async () => {
    const w = world();
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const rose = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    const stockAfterOrder = (await w.api.getItem(ITEM.sparkling)).available!;
    await w.harbor.acceptOrder(rose.id);
    await w.harbor.startPreparing(rose.id);
    await w.harbor.markReady(rose.id);
    const [d] = await w.dispatcher.listDeliveries();
    await w.dispatcher.offerDelivery(d!.id, ACTOR.driverA);
    for (const step of ["acceptOffer", "arriveAtPickup"] as const) await w.driverA[step](d!.id);
    await w.driverA.confirmPickup(d!.id, "ok");
    await w.driverA.departPickup(d!.id);
    await w.driverA.arriveAtDropoff(d!.id);
    // A product delivery can't skip the recipient check.
    expect(await code(w.driverA.completeDelivery(d!.id, "NOT_REQUIRED", "left at door"))).toBe(
      "VALIDATION_FAILED"
    );
    const failed = await w.driverA.completeDelivery(d!.id, "SIM_FAILED", "Recipient could not be verified");
    expect(failed.state).toBe("DELIVERY_FAILED");
    expect(await code(w.driverA.completeDelivery(d!.id, "SIM_PASSED", "retry"))).toBe("INVALID_TRANSITION");
    await w.driverA.startReturn(d!.id);
    expect((await w.driverA.confirmReturned(d!.id)).state).toBe("RETURNED");
    expect((await w.api.getOrder(rose.id)).state).toBe("FULFILLMENT_FAILED");
    expect((await w.api.getItem(ITEM.sparkling)).available).toBe(stockAfterOrder + 2);
  });

  it("partner decides customer cancellation requests and rejected orders release stock", async () => {
    const w = world();
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const rose = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    const ice = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.ice))!;
    await w.api.requestOrderCancel(rose.id);
    expect((await w.harbor.decideCancellation(rose.id, true)).state).toBe("CANCELLED");
    expect(await code(w.gaslamp.rejectOrder(ice.id, ""))).toBe("VALIDATION_FAILED");
    const before = (await w.api.getItem(ITEM.ice)).available!;
    expect((await w.gaslamp.rejectOrder(ice.id, "Freezer down")).state).toBe("REJECTED");
    expect((await w.api.getItem(ITEM.ice)).available).toBe(before + 1);
  });

  it("FLOW-005: the simulator plays every other actor to completion through their own permissions", async () => {
    const w = world();
    await w.admin.sim.placeDemoOrder("DELIVERY");
    await w.admin.sim.placeDemoOrder("BARTENDER");
    const actions: string[] = [];
    for (let i = 0; i < 40; i++) {
      const step = await stepOtherActors(w.api, []);
      if (!step) break;
      actions.push(step.action);
    }
    expect(await stepOtherActors(w.api, [])).toBeNull();
    expect((await w.api.listOrders()).map((o) => o.state)).toEqual(["FULFILLED", "FULFILLED", "FULFILLED"]);
    expect(actions.filter((a) => a === "delivery.delivered")).toHaveLength(2);
    expect(actions).toContain("booking.completed");
    const [d] = await w.dispatcher.listDeliveries();
    expect(d!.dropoff.city).toBe("San Diego");
    expect(d!.itemCount).toBeGreaterThan(0);

    // Roles the person plays are left alone.
    const v = world();
    await v.admin.sim.placeDemoOrder("DELIVERY");
    expect(await stepOtherActors(v.api, ["PARTNER_STAFF"])).toBeNull();
  });

  it("review fixes: repeat rejection is refused, every stock change bumps the version, customer sim still advances services", async () => {
    const w = world();
    const orders = await w.admin.sim.placeDemoOrder("DELIVERY");
    const ice = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.ice))!;
    await w.gaslamp.rejectOrder(ice.id, "Freezer down");
    const afterReject = (await w.api.getItem(ITEM.ice)).available;
    expect(await code(w.gaslamp.rejectOrder(ice.id, "again"))).toBe("INVALID_TRANSITION");
    expect((await w.api.getItem(ITEM.ice)).available).toBe(afterReject);

    // A checkout between read and save makes the partner's count stale.
    const [inv] = (await w.harbor.listInventory()).filter((i) => i.itemId === ITEM.sparkling);
    await w.admin.sim.placeDemoOrder("DELIVERY");
    expect(await code(w.harbor.adjustInventory(ITEM.sparkling, 50, inv!.version))).toBe("VERSION_CONFLICT");

    // Customer-only world: the simulator plays the professional until the service is delivered.
    const v = world();
    const [svc] = await v.admin.sim.placeDemoOrder("BARTENDER");
    for (let i = 0; i < 6; i++) await v.api.sim.advanceOrders();
    expect((await v.api.getOrder(svc!.id)).state).toBe("FULFILLED");
  });
});
