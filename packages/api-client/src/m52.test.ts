import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, isApiError, type MockApi } from "./index";

let clock = new Date("2026-11-05T20:00:00Z");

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
  clock = new Date("2026-11-05T20:00:00Z");
  const api = createMockApi({ now: () => clock });
  return {
    api,
    admin: api.ops(ACTOR.orgAdmin),
    harbor: api.ops(ACTOR.partnerHarbor),
    support: api.ops(ACTOR.support),
    dispatcher: api.ops(ACTOR.dispatcher),
    driver: api.ops(ACTOR.driverA),
  };
}

const confirm = {
  addressId: SEED_ADDRESSES[0]!.id,
  window: { kind: "ASAP" as const, timeZone: "America/Los_Angeles" as const },
  paymentMethod: "SIM_CARD_OK" as const,
};

async function checkoutAll(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return api.confirmCheckout(cs.id, confirm, `${key}-confirm`);
}

async function eventWorld() {
  const w = world();
  const d = await w.api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
  await w.api.addEventDraftToCart(d.id);
  await checkoutAll(w.api, "event-order");
  const [event] = await w.api.listEvents();
  return { ...w, event: event! };
}

describe("simulated wallet (SCR-CW-038)", () => {
  it("support credits add to the balance; refunds are listed but go back to the simulated card", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 2);
    const done = await checkoutAll(w.api, "wallet");
    const orderId = done.orderIds[0]!;
    expect((await w.api.getWallet()).balance.minorUnits).toBe(0);

    const tk = await w.api.openTicket({ orderId, message: "A bottle arrived broken" });
    await w.support.assignTicket(tk.id);
    await w.support.resolveTicket(tk.id, { action: "CREDIT", amountMinor: 1000, note: "Broken" });
    let wallet = await w.api.getWallet();
    expect(wallet.balance.minorUnits).toBe(1000);
    expect(wallet.entries[0]).toMatchObject({ kind: "CREDIT", reasonKey: "wallet.reason.support_credit" });

    await w.harbor.rejectOrder(orderId, "Closed today");
    wallet = await w.api.getWallet();
    expect(wallet.balance.minorUnits).toBe(1000);
    expect(wallet.entries[0]).toMatchObject({
      kind: "REFUND",
      amount: { minorUnits: 6400 },
      reasonKey: "wallet.reason.order_rejected",
    });
  });

  it("removing a substituted item refunds that line once", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    await w.api.addToCart(ITEM.cava, 1);
    const done = await checkoutAll(w.api, "sub-refund");
    const sub = await w.harbor.reportShortage(done.orderIds[0]!, ITEM.sparkling, "Shelf empty");
    await w.api.decideSubstitution(sub.id, false, sub.version);
    const refunds = (await w.api.getWallet()).entries.filter((e) => e.kind === "REFUND");
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: { minorUnits: 3200 },
      reasonKey: "wallet.reason.item_removed",
    });
  });
});

describe("notifications (SCR-CW-040)", () => {
  it("lists what others did to the customer's records, newest first, and tracks read state", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(w.api, "notify");
    const orderId = done.orderIds[0]!;
    expect((await w.api.listNotifications()).items).toHaveLength(0); // own actions are not news
    await w.harbor.acceptOrder(orderId);
    await w.harbor.reportShortage(orderId, ITEM.sparkling, "Shelf empty");
    const feed = await w.api.listNotifications();
    expect(feed.unread).toBe(2);
    expect(feed.items.map((n) => n.type)).toEqual(["substitution_awaiting_approval", "order_accepted"]);
    expect(feed.items[1]).toMatchObject({
      href: `/orders/${orderId}`,
      params: { order: orderId.slice(-6).toUpperCase() },
    });
    expect(feed.items[0]!.href).toBe(`/orders/${orderId}`);

    const read = await w.api.markNotificationsRead(feed.items[0]!.sequence);
    expect(read.unread).toBe(0);
    expect(await code(w.api.markNotificationsRead(-1))).toBe("VALIDATION_FAILED");
    // Read state never moves backwards.
    expect((await w.api.markNotificationsRead(1)).unread).toBe(0);
  });
});

describe("event timeline, team chat and item changes (SCR-CW-028/031/033, ADR-021)", () => {
  it("timeline lists the event's own history, oldest last, attributed by role", async () => {
    const { api, admin, event } = await eventWorld();
    const r = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: { ...event.details, guestCount: 40 },
      note: "",
    });
    await admin.decideEventRevision(r.id, true, "");
    const tl = await api.getEventTimeline(event.id);
    expect(tl[0]).toMatchObject({ type: "event_revision_applied", by: "TEAM" });
    expect(tl.some((x) => x.type === "event_confirmed" && x.by === "ORGANIZER")).toBe(true);
    expect(tl.some((x) => x.type === "order_created")).toBe(true);
    expect(tl.map((x) => x.sequence)).toEqual([...tl.map((x) => x.sequence)].sort((a, b) => b - a));
  });

  it("organizer and events team chat; the journal never stores the text; support cannot post", async () => {
    const { api, admin, support, event } = await eventWorld();
    expect(await code(api.postEventMessage(event.id, "   "))).toBe("VALIDATION_FAILED");
    await api.postEventMessage(event.id, "Can the bar open at 7?");
    expect(await code(support.postEventMessage(event.id, "Hi"))).toBe("FORBIDDEN_SCOPE");
    await admin.postEventMessage(event.id, "Yes, 7 works.");
    const msgs = await api.listEventMessages(event.id);
    expect(msgs.map((m) => [m.author, m.body])).toEqual([
      ["ORGANIZER", "Can the bar open at 7?"],
      ["TEAM", "Yes, 7 works."],
    ]);
    expect((await support.listEventMessages(event.id)).length).toBe(2);
    const journal = await admin.listAudit(500);
    expect(JSON.stringify(journal)).not.toContain("bar open");
    expect((await api.listNotifications()).items[0]).toMatchObject({ type: "event_message_posted" });
  });

  it("an approved increase opens a supplementary order; a decrease comes off an unstarted order with a refund", async () => {
    const { api, admin, event } = await eventWorld();
    const ordersBefore = (await api.listOrders()).length;
    const product = event.details.items.find((i) => i.kind === "PRODUCT")!;
    const more = event.details.items.map((i) =>
      i.referenceId === product.referenceId ? { ...i, quantity: i.quantity + 2 } : i
    );
    const r1 = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: { ...event.details, items: more },
      note: "",
    });
    await admin.decideEventRevision(r1.id, true, "");
    const after = await api.getEvent(event.id);
    expect(after.orderIds).toHaveLength(event.orderIds.length + 1);
    expect((await api.listOrders()).length).toBe(ordersBefore + 1);
    const extra = await api.getOrder(after.orderIds.find((id) => !event.orderIds.includes(id))!);
    expect(extra.lines).toEqual([expect.objectContaining({ itemId: product.referenceId, quantity: 2 })]);

    // Decrease by 3: 2 come off the supplementary order (cancelled), 1 off the original.
    const fewer = more.map((i) =>
      i.referenceId === product.referenceId ? { ...i, quantity: i.quantity - 3 } : i
    );
    const r2 = await api.proposeEventRevision(event.id, {
      baseVersion: 2,
      details: { ...after.details, items: fewer },
      note: "",
    });
    await admin.decideEventRevision(r2.id, true, "");
    expect((await api.getOrder(extra.id)).state).toBe("CANCELLED");
    const wallet = await api.getWallet();
    expect(wallet.entries.some((e) => e.reasonKey === "wallet.reason.event_change")).toBe(true);
    expect(wallet.balance.minorUnits).toBe(0);

    // Once the provider is preparing, a further decrease is refused and nothing changes.
    const original = (await api.listOrders()).find(
      (o) => event.orderIds.includes(o.id) && o.lines.some((l) => l.itemId === product.referenceId)
    )!;
    const staff = (
      await Promise.all([ACTOR.partnerHarbor, ACTOR.partnerGaslamp].map((id) => api.ops(id).me()))
    ).find((a) => a.organizationId === original.providerId)!;
    const partner = api.ops(staff.id);
    await partner.acceptOrder(original.id);
    await partner.startPreparing(original.id);
    const ev = await api.getEvent(event.id);
    const less = ev.details.items.map((i) =>
      i.referenceId === product.referenceId ? { ...i, quantity: Math.max(1, i.quantity - 1) } : i
    );
    const r3 = await api.proposeEventRevision(event.id, {
      baseVersion: ev.version,
      details: { ...ev.details, items: less },
      note: "",
    });
    expect(await code(admin.decideEventRevision(r3.id, true, ""))).toBe("VALIDATION_FAILED");
    expect((await api.listEventRevisions(event.id)).find((x) => x.id === r3.id)!.state).toBe("REVIEWING");
    expect((await api.getEvent(event.id)).version).toBe(ev.version);
  });
});

describe("order tracking (SCR-CW-024)", () => {
  it("shows delivery progress and the demo driver name, never contact details", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(w.api, "track");
    const id = done.orderIds[0]!;
    expect(await w.api.getOrderTracking(id)).toMatchObject({
      deliveryState: null,
      progress: 0,
      driverName: null,
    });
    await w.harbor.acceptOrder(id);
    await w.harbor.startPreparing(id);
    await w.harbor.markReady(id);
    const [d] = await w.dispatcher.listDeliveries();
    await w.dispatcher.offerDelivery(d!.id, ACTOR.driverA);
    await w.driver.setAvailability(true).catch(() => undefined);
    await w.driver.acceptOffer(d!.id);
    const t = await w.api.getOrderTracking(id);
    expect(t).toMatchObject({ deliveryState: "ASSIGNED", driverName: "Driver A" });
    expect(t.progress).toBeGreaterThan(0);
    expect(Object.keys(t).sort()).toEqual([
      "deliveryState",
      "driverName",
      "orderId",
      "progress",
      "updatedAt",
    ]);
    expect(await code(w.api.getOrderTracking("c0000000-0000-4000-8000-000000000999"))).toBe(
      "RESOURCE_NOT_FOUND"
    );
  });
});

describe("state migration", () => {
  it("a saved v5 world loads with empty wallet, chat and read state", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const v5 = JSON.parse(w.api.exportState()) as Record<string, unknown>;
    delete v5.wallet;
    delete v5.notifyReadSeq;
    delete v5.eventMessages;
    v5.v = 5;
    const loaded = createMockApi({
      now: () => clock,
      storage: { load: () => JSON.stringify(v5), save: () => {} },
    });
    expect((await loaded.getCart()).lines).toHaveLength(1);
    expect((await loaded.getWallet()).entries).toEqual([]);
    expect(JSON.parse(loaded.exportState()).v).toBe(7);
  });
});

describe("paying with the demo wallet", () => {
  it("needs the whole total in credit, debits it, and refunds of that order return as credit", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const first = await checkoutAll(w.api, "earn");
    const tk = await w.api.openTicket({ orderId: first.orderIds[0]!, message: "Bottle broken" });
    await w.support.assignTicket(tk.id);
    await w.support.resolveTicket(tk.id, { action: "CREDIT", amountMinor: 3200, note: "Broken" });

    await w.api.addToCart(ITEM.sparkling, 2);
    let cart = await w.api.getCart();
    let cs = await w.api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "wallet-short-create"
    );
    cs = await w.api.confirmCheckout(
      cs.id,
      { ...confirm, paymentMethod: "SIM_WALLET" },
      "wallet-short-confirm"
    );
    expect(cs).toMatchObject({ state: "FAILED", failureCode: "WALLET_INSUFFICIENT" });
    expect((await w.api.getCart()).lines).toHaveLength(1); // nothing committed

    await w.api.updateCartLine((await w.api.getCart()).lines[0]!.id, { quantity: 1 });
    cart = await w.api.getCart();
    cs = await w.api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "wallet-pay-create"
    );
    cs = await w.api.confirmCheckout(
      cs.id,
      { ...confirm, paymentMethod: "SIM_WALLET" },
      "wallet-pay-confirm"
    );
    expect(cs.state).toBe("COMPLETED");
    let wallet = await w.api.getWallet();
    expect(wallet.balance.minorUnits).toBe(0);
    expect(wallet.entries[0]).toMatchObject({ kind: "DEBIT", reasonKey: "wallet.reason.paid_order" });

    await w.harbor.rejectOrder(cs.orderIds[0]!, "Closed");
    wallet = await w.api.getWallet();
    expect(wallet.balance.minorUnits).toBe(3200);
    expect(wallet.entries[0]).toMatchObject({ kind: "CREDIT", reasonKey: "wallet.reason.order_rejected" });
  });
});

describe("substitutions with wallet payments and event changes (PR #7 review)", () => {
  it("a cheaper substitute on a wallet-paid order credits the difference, so a full cancel returns what was paid", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const first = await checkoutAll(w.api, "sub-earn");
    const tk = await w.api.openTicket({ orderId: first.orderIds[0]!, message: "Bottle broken" });
    await w.support.assignTicket(tk.id);
    await w.support.resolveTicket(tk.id, { action: "CREDIT", amountMinor: 3200, note: "Broken" });

    await w.api.addToCart(ITEM.sparkling, 1);
    const cart = await w.api.getCart();
    const cs = await w.api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "sub-pay-create"
    );
    const paid = await w.api.confirmCheckout(
      cs.id,
      { ...confirm, paymentMethod: "SIM_WALLET" },
      "sub-pay-confirm"
    );
    const orderId = paid.orderIds[0]!;
    expect((await w.api.getWallet()).balance.minorUnits).toBe(0);

    await w.harbor.acceptOrder(orderId);
    const sub = await w.harbor.reportShortage(orderId, ITEM.sparkling, "Shelf empty");
    expect(sub.proposedItemId).toBe(ITEM.cava);
    const diff = sub.originalUnitPrice.minorUnits - sub.proposedUnitPrice!.minorUnits;
    expect(diff).toBeGreaterThan(0);
    await w.api.decideSubstitution(sub.id, true, sub.version);
    const wallet = await w.api.getWallet();
    expect(wallet.balance.minorUnits).toBe(diff);
    expect(wallet.entries[0]).toMatchObject({
      kind: "CREDIT",
      reasonKey: "wallet.reason.substitution_cheaper",
    });

    await w.api.requestOrderCancel(orderId);
    await w.harbor.decideCancellation(orderId, true);
    expect((await w.api.getOrder(orderId)).state).toBe("CANCELLED");
    expect((await w.api.getWallet()).balance.minorUnits).toBe(3200);
  });

  it("an event change cannot reduce a line that is waiting on the customer's substitution answer", async () => {
    const { api, admin, event } = await eventWorld();
    const product = event.details.items.find((i) => i.kind === "PRODUCT" && i.quantity > 1)!;
    const order = (await api.listOrders()).find(
      (o) => event.orderIds.includes(o.id) && o.lines.some((l) => l.itemId === product.referenceId)
    )!;
    const staff = (
      await Promise.all([ACTOR.partnerHarbor, ACTOR.partnerGaslamp].map((id) => api.ops(id).me()))
    ).find((a) => a.organizationId === order.providerId)!;
    const partner = api.ops(staff.id);
    await partner.acceptOrder(order.id);
    const sub = await partner.reportShortage(order.id, product.referenceId, "Shelf empty");

    const less = event.details.items.map((i) =>
      i.referenceId === product.referenceId ? { ...i, quantity: i.quantity - 1 } : i
    );
    const r = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: { ...event.details, items: less },
      note: "",
    });
    expect(await code(admin.decideEventRevision(r.id, true, ""))).toBe("VALIDATION_FAILED");
    const line = (await api.getOrder(order.id)).lines.find((l) => l.itemId === product.referenceId)!;
    expect(line.quantity).toBe(sub.quantity);
    expect((await api.getWallet()).entries).toHaveLength(0);
  });
});
