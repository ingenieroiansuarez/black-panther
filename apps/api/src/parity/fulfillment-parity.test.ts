import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type { Booking, Cart, CheckoutSession, Delivery, InventoryPosition, Order } from "@bp/contracts";
import { apiBackend, memoryBackend, simulatorBackend, type Backend, type Outcome, feeds } from "./backends";
import { normalize } from "./normalize";

const STAFF = [
  ACTOR.partnerHarbor,
  ACTOR.partnerGaslamp,
  ACTOR.bartender1,
  ACTOR.djCoastal,
  ACTOR.partnerEventCo,
  ACTOR.driverA,
  ACTOR.dispatcher,
  ACTOR.support,
  ACTOR.orgAdmin,
];

const ok = <T>(o: Outcome<T>): T => {
  if ("error" in o) throw new Error(`expected success, got ${o.error}`);
  return o.ok;
};

/**
 * A store order taken through preparation, dispatch, a failed recipient check and a return; a
 * professional's booking from acceptance to completion; and the refusals on the way. Every answer is
 * recorded and compared across the engine, the simulator and the API.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  const A = ACTOR;

  // Customer A buys from a store and from a professional.
  await b.addToCart(ITEM.sparkling, 2);
  await b.addToCart(ITEM.cava, 1);
  const cart = ok(await b.addToCart(ITEM.bartender, 2)) as Cart;
  const lines = (...items: string[]) => cart.lines.filter((l) => items.includes(l.itemId)).map((l) => l.id);
  const pay = {
    addressId: SEED_ADDRESSES[0]!.id,
    window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
    paymentMethod: "SIM_CARD_OK",
  } as const;
  const s1 = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: lines(ITEM.sparkling, ITEM.bartender), mode: "PARTIAL" },
      "ff-create-1"
    )
  ) as CheckoutSession;
  ok(await b.confirmCheckout(s1.id, pay, "ff-confirm-1"));
  const s2 = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: lines(ITEM.cava), mode: "COMBINED" },
      "ff-create-2"
    )
  ) as CheckoutSession;
  ok(await b.confirmCheckout(s2.id, pay, "ff-confirm-2"));
  const orders = ok(await b.orders());
  const store = orders.find((o) => o.lines[0]!.itemId === ITEM.sparkling)!;
  const later = orders.find((o) => o.lines[0]!.itemId === ITEM.cava)!;
  const service = orders.find((o) => o.lines[0]!.itemId === ITEM.bartender)!;

  // The store.
  t.harborOrders = await b.ops(A.partnerHarbor, "listOrders");
  t.otherStore = await b.ops(A.partnerGaslamp, "acceptOrder", store.id);
  t.stale = await b.ops(A.partnerHarbor, "acceptOrder", store.id, 7);
  t.accepted = await b.ops(A.partnerHarbor, "acceptOrder", store.id, store.version);
  t.again = await b.ops(A.partnerHarbor, "acceptOrder", store.id);
  t.readyTooSoon = await b.ops(A.partnerHarbor, "markReady", store.id);
  t.preparing = await b.ops(A.partnerHarbor, "startPreparing", store.id);
  t.ready = await b.ops(A.partnerHarbor, "markReady", store.id);
  t.blankReason = await b.ops(A.partnerHarbor, "rejectOrder", later.id, " ");
  t.rejected = await b.ops(A.partnerHarbor, "rejectOrder", later.id, "Closed for inventory");
  t.rejectAgain = await b.ops(A.partnerHarbor, "rejectOrder", later.id, "Closed");

  const inventory = ok(await b.ops(A.partnerHarbor, "listInventory")) as InventoryPosition[];
  t.inventory = inventory;
  const cava = inventory.find((i) => i.itemId === ITEM.cava)!;
  t.staleCount = await b.ops(A.partnerHarbor, "adjustInventory", ITEM.cava, 10, cava.version - 1);
  t.otherCount = await b.ops(A.partnerGaslamp, "adjustInventory", ITEM.cava, 10, cava.version);
  t.badCount = await b.ops(A.partnerHarbor, "adjustInventory", ITEM.cava, -1, cava.version);
  t.counted = await b.ops(A.partnerHarbor, "adjustInventory", ITEM.cava, 10, cava.version);

  // Dispatch and the driver: a failed recipient check and a return.
  const queue = ok(await b.ops(A.dispatcher, "listDeliveries")) as Delivery[];
  t.queue = queue;
  const d = queue[0]!.id;
  t.offline = await b.ops(A.dispatcher, "offerDelivery", d, A.driverB);
  t.online = await b.ops(A.driverA, "setAvailability", true);
  t.drivers = await b.ops(A.dispatcher, "listDrivers");
  t.offered = await b.ops(A.dispatcher, "offerDelivery", d, A.driverA);
  t.driverBSees = await b.ops(A.driverB, "listDeliveries");
  t.notYours = await b.ops(A.driverB, "acceptOffer", d);
  t.taken = await b.ops(A.driverA, "acceptOffer", d);
  t.status = await b.ops(A.driverA, "myStatus");
  t.outOfOrder = await b.ops(A.driverA, "departPickup", d);
  t.atPickup = await b.ops(A.driverA, "arriveAtPickup", d);
  t.noNote = await b.ops(A.driverA, "confirmPickup", d, "");
  t.pickedUp = await b.ops(A.driverA, "confirmPickup", d, "2 bottles, sealed");
  t.storeOrderOnTheWay = await b.order(store.id);
  t.inTransit = await b.ops(A.driverA, "departPickup", d);
  t.atDropoff = await b.ops(A.driverA, "arriveAtDropoff", d);
  t.skippedCheck = await b.ops(A.driverA, "completeDelivery", d, "NOT_REQUIRED", "Left at the door");
  t.failedCheck = await b.ops(A.driverA, "completeDelivery", d, "SIM_FAILED", "No adult present");
  t.returning = await b.ops(A.driverA, "startReturn", d);
  t.returned = await b.ops(A.driverA, "confirmReturned", d);
  t.storeOrderAtEnd = await b.order(store.id);

  // The professional.
  const [booking] = ok(await b.orderBookings(service.id)) as Booking[];
  t.proBookings = await b.ops(A.bartender1, "listBookings");
  t.otherPro = await b.ops(A.djCoastal, "acceptBooking", booking!.id);
  t.blankDecline = await b.ops(A.bartender1, "declineBooking", booking!.id, "");
  t.confirmed = await b.ops(A.bartender1, "acceptBooking", booking!.id, booking!.version);
  t.serviceAccepted = await b.order(service.id);
  t.checkedIn = await b.ops(A.bartender1, "checkInBooking", booking!.id);
  t.started = await b.ops(A.bartender1, "startBooking", booking!.id);
  t.completed = await b.ops(A.bartender1, "completeBooking", booking!.id);
  t.serviceAtEnd = await b.order(service.id);
  t.declineDone = await b.ops(A.bartender1, "declineBooking", booking!.id, "Too late");

  t.wallet = await b.wallet();
  t.ordersAtEnd = ok(await b.orders()).sort((x: Order, y: Order) =>
    x.lines[0]!.itemId.localeCompare(y.lines[0]!.itemId)
  );
  // M6.5c3: what each profile was told.
  t.feeds = await feeds(b, STAFF);
  return t;
}

describe("parity: fulfillment behaves the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.otherStore).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.stale).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory.offline).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.skippedCheck).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.failedCheck).toMatchObject({ ok: { state: "DELIVERY_FAILED" } });
    expect(memory.storeOrderAtEnd).toMatchObject({ ok: { state: "FULFILLMENT_FAILED" } });
    expect(memory.serviceAtEnd).toMatchObject({ ok: { state: "FULFILLED" } });
    expect(memory.counted).toMatchObject({ ok: { onHand: 10 } });
    const expected = normalize(memory) as Record<string, unknown>;
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory))
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(expected[key]);
    }
  });
});
