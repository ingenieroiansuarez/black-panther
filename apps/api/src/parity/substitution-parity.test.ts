import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type { Cart, CheckoutSession, Delivery, Order, Substitution } from "@bp/contracts";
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
/** Lists come back newest first; proposals made in the same millisecond are put in a fixed order. */
const byItem = (o: Outcome<unknown>) =>
  "ok" in o
    ? { ok: [...(o.ok as Substitution[])].sort((x, y) => x.originalItemId.localeCompare(y.originalItemId)) }
    : o;

/**
 * A store reports short items on two orders: the customer approves a cheaper alternative, removes an item
 * with no alternative, and removes the only item of the other order (which cancels it); the store is held
 * until each answer; then the remaining order is handed over and tracked to its driver. Every answer is
 * recorded and compared across the engine, the simulator and the API.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  const A = ACTOR;
  const pay = {
    addressId: SEED_ADDRESSES[0]!.id,
    window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
    paymentMethod: "SIM_CARD_OK",
  } as const;

  await b.addToCart(ITEM.sparkling, 2);
  await b.addToCart(ITEM.tequila, 1);
  const cart = ok(await b.addToCart(ITEM.cava, 2)) as Cart;
  const lines = (...items: string[]) => cart.lines.filter((l) => items.includes(l.itemId)).map((l) => l.id);
  const s1 = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: lines(ITEM.sparkling, ITEM.tequila), mode: "PARTIAL" },
      "sub-create-1"
    )
  ) as CheckoutSession;
  ok(await b.confirmCheckout(s1.id, pay, "sub-confirm-1"));
  const s2 = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: lines(ITEM.cava), mode: "COMBINED" },
      "sub-create-2"
    )
  ) as CheckoutSession;
  ok(await b.confirmCheckout(s2.id, pay, "sub-confirm-2"));
  const orders = ok(await b.orders());
  const mixed = orders.find((o) => o.lines.length === 2)!;
  const single = orders.find((o) => o.lines[0]!.itemId === ITEM.cava)!;

  // The store reports the sparkling wine short; refusals on the way.
  t.otherStore = await b.ops(A.partnerGaslamp, "reportShortage", mixed.id, ITEM.sparkling, "Broken");
  t.stale = await b.ops(A.partnerHarbor, "reportShortage", mixed.id, ITEM.sparkling, "Broken", 99);
  t.notOnOrder = await b.ops(A.partnerHarbor, "reportShortage", mixed.id, ITEM.cava, "Broken");
  t.blankReason = await b.ops(A.partnerHarbor, "reportShortage", mixed.id, ITEM.sparkling, "  ");
  const first = (t.short = await b.ops(
    A.partnerHarbor,
    "reportShortage",
    mixed.id,
    ITEM.sparkling,
    "Bottle broke in the cooler",
    mixed.version
  )) as Outcome<Substitution>;
  t.secondWhileWaiting = await b.ops(A.partnerHarbor, "reportShortage", mixed.id, ITEM.tequila, "Gone");
  t.accepted = await b.ops(A.partnerHarbor, "acceptOrder", mixed.id);
  t.prepareBlocked = await b.ops(A.partnerHarbor, "startPreparing", mixed.id);
  t.harborSees = byItem(await b.ops(A.partnerHarbor, "listSubstitutions"));
  t.gaslampSees = await b.ops(A.partnerGaslamp, "listSubstitutions");
  t.customerSees = byItem(await b.substitutions());

  // The customer approves the cheaper alternative.
  const x = ok(first);
  t.staleAnswer = await b.decideSubstitution(x.id, true, x.version - 1);
  t.approved = await b.decideSubstitution(x.id, true, x.version);
  t.answerAgain = await b.decideSubstitution(x.id, false);
  t.mixedAfterSwap = await b.order(mixed.id);

  // No curated alternative for the tequila: it can only be removed.
  const y = ok(
    (t.noAlternative = await b.ops(
      A.partnerHarbor,
      "reportShortage",
      mixed.id,
      ITEM.tequila,
      "Gone"
    )) as Outcome<Substitution>
  );
  t.approveNothing = await b.decideSubstitution(y.id, true);
  t.removed = await b.decideSubstitution(y.id, false);
  t.mixedAfterRemoval = await b.order(mixed.id);

  // The other order's only item is short and nothing similar is in stock: removing it cancels the order.
  const z = ok(
    (t.noneInStock = await b.ops(
      A.partnerHarbor,
      "reportShortage",
      single.id,
      ITEM.cava,
      "Gone"
    )) as Outcome<Substitution>
  );
  t.removedLast = await b.decideSubstitution(z.id, false);
  t.singleAtEnd = await b.order(single.id);
  t.trackCancelled = await b.tracking(single.id);

  // The rest is prepared, handed over and tracked to its driver.
  t.trackNew = await b.tracking(mixed.id);
  t.preparing = await b.ops(A.partnerHarbor, "startPreparing", mixed.id);
  t.ready = await b.ops(A.partnerHarbor, "markReady", mixed.id);
  t.trackQueued = await b.tracking(mixed.id);
  const d = (ok(await b.ops(A.dispatcher, "listDeliveries")) as Delivery[]).find(
    (x) => x.orderId === mixed.id
  )!;
  await b.ops(A.driverA, "setAvailability", true);
  await b.ops(A.dispatcher, "offerDelivery", d.id, A.driverA);
  t.takeOffer = await b.ops(A.driverA, "acceptOffer", d.id);
  t.trackAssigned = await b.tracking(mixed.id);

  t.inventory = await b.ops(A.partnerHarbor, "listInventory");
  t.harborAtEnd = byItem(await b.ops(A.partnerHarbor, "listSubstitutions"));
  t.wallet = await b.wallet();
  t.ordersAtEnd = ok(await b.orders()).sort((p: Order, q: Order) => p.total.minorUnits - q.total.minorUnits);
  // M6.5c3: what each profile was told.
  t.feeds = await feeds(b, STAFF);
  return t;
}

describe("parity: substitutions and tracking behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.otherStore).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.stale).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory.short).toMatchObject({ ok: { state: "AWAITING_APPROVAL", proposedItemId: ITEM.cava } });
    expect(memory.prepareBlocked).toEqual({ error: "SUBSTITUTION_APPROVAL_REQUIRED" });
    expect(memory.approved).toMatchObject({ ok: { state: "APPROVED" } });
    expect(memory.noneInStock).toMatchObject({
      ok: { proposedItemId: null, rationale: ["sub.why.noneInStock"] },
    });
    expect(memory.singleAtEnd).toMatchObject({ ok: { state: "CANCELLED" } });
    expect(memory.trackAssigned).toMatchObject({ ok: { deliveryState: "ASSIGNED", driverName: "Driver A" } });
    const expected = normalize(memory) as Record<string, unknown>;
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory))
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(expected[key]);
    }
  });
});
