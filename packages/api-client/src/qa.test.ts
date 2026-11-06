import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, isApiError, type MockApi } from "./index";

/** Regressions from the M5 self-review (ADR-025): sequences the earlier suites never tried. */
const NOW = new Date("2026-11-06T02:00:00.000Z");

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
  const api = createMockApi({ seed: 1, now: () => NOW });
  return {
    api,
    harbor: api.ops(ACTOR.partnerHarbor),
    gaslamp: api.ops(ACTOR.partnerGaslamp),
    pro: api.ops(ACTOR.bartender1),
    admin: api.ops(ACTOR.orgAdmin),
    dispatcher: api.ops(ACTOR.dispatcher),
    driver: api.ops(ACTOR.driverA),
    support: api.ops(ACTOR.support),
  };
}
type W = ReturnType<typeof world>;

let keys = 0;
async function buy(api: MockApi, paymentMethod: "SIM_CARD_OK" | "SIM_WALLET" = "SIM_CARD_OK") {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `qa-key-${++keys}`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod,
    },
    `qa-key-${++keys}`
  );
}
async function credit(w: W, orderId: string, minor: number) {
  const t = await w.api.openTicket({ orderId, message: "broken bottle" });
  await w.support.assignTicket(t.id);
  return w.support.resolveTicket(t.id, { action: "CREDIT", amountMinor: minor, note: "ok" });
}
const balance = async (api: MockApi) => (await api.getWallet()).balance.minorUnits;
const stock = async (w: W, itemId: string) =>
  (await w.admin.listInventory()).find((i) => i.itemId === itemId)!.onHand;

/** Funds the demo wallet with a support credit on a card-paid order. */
async function fund(w: W, minor: number) {
  // Bartender hours have no stock limit, so one card order can back any test amount.
  await w.api.addToCart(ITEM.bartender, Math.ceil(minor / 7500));
  const cs = await buy(w.api);
  await credit(w, cs.orderIds[0]!, minor);
}

describe("self-review regressions", () => {
  it("a cart line update can only change quantity and selection", async () => {
    const w = world();
    const cart = await w.api.addToCart(ITEM.sparkling, 2);
    const line = cart.lines[0]!;
    await w.api.updateCartLine(line.id, {
      quantity: 3,
      priceSnapshot: { currency: "USD", minorUnits: 1 },
      providerId: "a1f2c3d4-0000-4000-8000-000000000002",
    } as never);
    const after = (await w.api.getCart()).lines[0]!;
    expect(after.quantity).toBe(3);
    expect(after.priceSnapshot).toEqual(line.priceSnapshot);
    expect(after.providerId).toBe(line.providerId);
  });

  it("a package can't go in the cart without an event draft", async () => {
    const w = world();
    const [pkg] = await w.api.listCatalog(["PACKAGE"]);
    expect(await code(w.api.addToCart(pkg!.id, 1))).toBe("VALIDATION_FAILED");
  });

  it("a repeated order command is refused and creates no second delivery", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 2);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.harbor.acceptOrder(id);
    expect(await code(w.harbor.acceptOrder(id))).toBe("INVALID_TRANSITION");
    await w.harbor.startPreparing(id);
    expect(await code(w.harbor.startPreparing(id))).toBe("INVALID_TRANSITION");
    await w.harbor.markReady(id);
    expect(await code(w.harbor.markReady(id))).toBe("INVALID_TRANSITION");
    expect(await w.dispatcher.listDeliveries()).toHaveLength(1);
  });

  it("support credits are limited per order, once, and never on a refunded order", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    const t = await credit(w, id, 3000);
    expect(await code(w.support.resolveTicket(t.id, { action: "CREDIT", amountMinor: 200, note: "x" }))).toBe(
      "INVALID_TRANSITION"
    );
    expect(await code(credit(w, id, 201))).toBe("FORBIDDEN_SCOPE");
    await credit(w, id, 200);
    expect(await balance(w.api)).toBe(3200);

    await w.api.addToCart(ITEM.sparkling, 1);
    const other = (await buy(w.api)).orderIds[0]!;
    await w.api.requestOrderCancel(other);
    await w.harbor.decideCancellation(other, true);
    expect(await code(credit(w, other, 100))).toBe("FORBIDDEN_SCOPE");
  });

  it("a resolved ticket keeps its resolution; repeats on a closed ticket are refused", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    const t = await credit(w, id, 100);
    expect(await code(w.api.markTicketSolved(t.id))).toBe("INVALID_TRANSITION");
    expect((await w.api.getTicket(t.id)).resolution?.action).toBe("CREDIT");
    await w.api.closeTicket(t.id);
    expect(await code(w.api.closeTicket(t.id))).toBe("INVALID_TRANSITION");
  });

  it("the customer's simulator shortcut refunds and releases stock like a real cancellation", async () => {
    const w = world();
    await fund(w, 3200);
    const before = await stock(w, ITEM.sparkling);
    await w.api.addToCart(ITEM.sparkling, 1);
    const id = (await buy(w.api, "SIM_WALLET")).orderIds[0]!;
    expect(await balance(w.api)).toBe(0);
    await w.api.requestOrderCancel(id);
    await w.api.sim.advanceOrders();
    expect((await w.api.getOrder(id)).state).toBe("CANCELLED");
    expect(await balance(w.api)).toBe(3200);
    expect(await stock(w, ITEM.sparkling)).toBe(before);
  });

  it("the simulator shortcut journals each step", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.api.sim.advanceOrders();
    const types = (await w.admin.listAudit(50)).map((e) => e.eventType);
    expect(types).toContain("order.accepted");
    expect((await w.api.getOrder(id)).state).toBe("ACCEPTED");
  });

  it("a failed delivery refunds the customer and tells them", async () => {
    const w = world();
    await fund(w, 3200);
    await w.api.addToCart(ITEM.sparkling, 1);
    const id = (await buy(w.api, "SIM_WALLET")).orderIds[0]!;
    await w.harbor.acceptOrder(id);
    await w.harbor.startPreparing(id);
    await w.harbor.markReady(id);
    const d = (await w.dispatcher.listDeliveries()).find((x) => x.orderId === id)!;
    await w.dispatcher.offerDelivery(d.id, ACTOR.driverA);
    await w.driver.acceptOffer(d.id);
    await w.driver.arriveAtPickup(d.id);
    await w.driver.confirmPickup(d.id, "sealed");
    await w.driver.departPickup(d.id);
    await w.driver.reportException(d.id, "no access");
    await w.driver.startReturn(d.id);
    await w.driver.confirmReturned(d.id);
    expect((await w.api.getOrder(id)).state).toBe("FULFILLMENT_FAILED");
    expect(await balance(w.api)).toBe(3200);
    const feed = await w.api.listNotifications();
    expect(feed.items.map((n) => n.type)).toContain("order_fulfillment_failed");
  });

  it("a shortage leaves the empty shelf at zero when the order is rejected or cancelled", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 5);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.harbor.reportShortage(id, ITEM.sparkling, "shelf empty");
    expect(await stock(w, ITEM.sparkling)).toBe(0);
    await w.harbor.rejectOrder(id, "nope");
    expect(await stock(w, ITEM.sparkling)).toBe(0);
  });

  it("a service order's cancellation is decided by its professional", async () => {
    const w = world();
    await w.api.addToCart(ITEM.bartender, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.api.requestOrderCancel(id);
    const b = (await w.pro.listBookings())[0]!;
    await w.pro.acceptBooking(b.id);
    expect(await code(w.pro.checkInBooking(b.id))).toBe("INVALID_TRANSITION");
    await w.pro.decideCancellation(id, true);
    expect((await w.api.getOrder(id)).state).toBe("CANCELLED");
    expect((await w.pro.listBookings())[0]!.state).toBe("CANCELLED");
  });

  it("a declined or expired booking ends a service order waiting on a cancellation", async () => {
    const w = world();
    await w.api.addToCart(ITEM.bartender, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.api.requestOrderCancel(id);
    await w.admin.sim.advanceClock(600);
    expect((await w.pro.listBookings())[0]!.state).toBe("EXPIRED");
    expect((await w.api.getOrder(id)).state).toBe("CANCELLED");
  });

  it("a professional can only keep a service order after accepting its booking", async () => {
    const w = world();
    await w.api.addToCart(ITEM.bartender, 1);
    const id = (await buy(w.api)).orderIds[0]!;
    await w.api.requestOrderCancel(id);
    // Denying while the booking is unanswered would leave the order in PREPARING after a decline.
    expect(await code(w.pro.decideCancellation(id, false))).toBe("INVALID_TRANSITION");
    const b = (await w.pro.listBookings())[0]!;
    await w.pro.acceptBooking(b.id);
    await w.pro.decideCancellation(id, false);
    expect((await w.api.getOrder(id)).state).toBe("PREPARING");
    expect((await w.pro.listBookings())[0]!.state).toBe("CONFIRMED");
  });

  it("an AI draft swaps a sold-out drink for a similar one in stock, so it can be booked", async () => {
    const w = world();
    await w.harbor.updateListing(ITEM.sparkling, { active: false }, 1);
    const d = await w.api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    expect(d.items.map((i) => i.referenceId)).not.toContain(ITEM.sparkling);
    expect(d.items.map((i) => i.referenceId)).toContain(ITEM.cava);
    expect(d.assumptions).toContain("estimate.swappedForStock");
    await w.api.addEventDraftToCart(d.id);
    expect((await w.api.getCart()).lines.length).toBeGreaterThan(0);
  });

  it("a wallet-paid event pays for what a revision adds", async () => {
    const w = world();
    await fund(w, 150000);
    const draft = await w.api.draftEventFromPrompt("Rooftop birthday for 10 guests on Saturday", "en");
    await w.api.addEventDraftToCart(draft.id);
    await buy(w.api, "SIM_WALLET");
    const [e] = await w.api.listEvents();
    const before = await balance(w.api);
    const details = {
      ...e!.details,
      items: e!.details.items.map((i) =>
        i.referenceId === ITEM.ice ? { ...i, quantity: i.quantity + 1 } : i
      ),
    };
    const r = await w.api.proposeEventRevision(e!.id, { baseVersion: e!.version, details, note: "more ice" });
    await w.admin.decideEventRevision(r.id, true, "ok");
    expect(await balance(w.api)).toBe(before - 900);
  });
});
