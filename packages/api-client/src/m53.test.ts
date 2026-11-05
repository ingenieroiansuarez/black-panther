import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, isApiError, type MockApi } from "./index";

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
    harbor: api.ops(ACTOR.partnerHarbor),
    gaslamp: api.ops(ACTOR.partnerGaslamp),
    bartender: api.ops(ACTOR.bartender1),
    admin: api.ops(ACTOR.orgAdmin),
    dispatcher: api.ops(ACTOR.dispatcher),
  };
}

async function checkoutAll(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-confirm`
  );
}

describe("provider listings (SCR-PA-003/004, SCR-PR-004)", () => {
  it("a partner edits its own price and visibility; customers see the change; other orgs are refused", async () => {
    const w = world();
    const mine = await w.harbor.listListings();
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((l) => l.active && l.version === 1)).toBe(true);
    const rose = mine.find((l) => l.id === ITEM.sparkling)!;

    expect(await code(w.gaslamp.updateListing(ITEM.sparkling, { priceMinor: 100 }, 1))).toBe(
      "FORBIDDEN_SCOPE"
    );
    expect(await code(w.dispatcher.listListings())).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.harbor.updateListing(ITEM.sparkling, { priceMinor: 0 }, 1))).toBe(
      "VALIDATION_FAILED"
    );
    expect(await code(w.harbor.updateListing(ITEM.sparkling, { priceMinor: rose.price.minorUnits }, 1))).toBe(
      "VALIDATION_FAILED"
    );

    // The customer added it at the old price: the cart keeps the price that was shown.
    await w.api.addToCart(ITEM.sparkling, 1);
    const updated = await w.harbor.updateListing(ITEM.sparkling, { priceMinor: 3500 }, 1);
    expect(updated).toMatchObject({ version: 2, active: true, price: { minorUnits: 3500 } });
    expect(await code(w.harbor.updateListing(ITEM.sparkling, { active: false }, 1))).toBe("VERSION_CONFLICT");
    expect((await w.api.getItem(ITEM.sparkling)).price.minorUnits).toBe(3500);
    expect((await w.api.getCart()).lines[0]!.priceSnapshot.minorUnits).toBe(rose.price.minorUnits);

    // Switched off: hidden from the catalog, cannot be added, and a cart line becomes a checkout issue.
    await w.harbor.updateListing(ITEM.sparkling, { active: false }, 2);
    expect((await w.api.listCatalog()).some((c) => c.id === ITEM.sparkling)).toBe(false);
    expect(await code(w.api.getItem(ITEM.sparkling))).toBe("RESOURCE_NOT_FOUND");
    expect(await code(w.api.addToCart(ITEM.sparkling, 1))).toBe("AVAILABILITY_CHANGED");
    const cart = await w.api.getCart();
    const cs = await w.api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "off-create"
    );
    expect(cs.state).toBe("REQUIRES_ACTION");
    expect((await w.harbor.listListings()).find((l) => l.id === ITEM.sparkling)!.active).toBe(false);

    const journal = await w.admin.listAudit(20);
    expect(journal[0]).toMatchObject({ aggregateType: "CATALOG", eventType: "catalog.listing_updated" });
  });
});

describe("hidden listings and substitutions", () => {
  it("a hidden listing is never offered as a substitute, and hiding it after the offer blocks approval", async () => {
    const w = world();
    await w.harbor.updateListing(ITEM.cava, { active: false }, 1);
    await w.api.addToCart(ITEM.sparkling, 1);
    let done = await checkoutAll(w.api, "sub-hidden");
    await w.harbor.acceptOrder(done.orderIds[0]!);
    const sub = await w.harbor.reportShortage(done.orderIds[0]!, ITEM.sparkling, "Shelf empty");
    expect(sub.proposedItemId).not.toBe(ITEM.cava);

    // Offered while visible, hidden before the customer answers.
    const w2 = world();
    await w2.api.addToCart(ITEM.sparkling, 1);
    done = await checkoutAll(w2.api, "sub-hide-later");
    await w2.harbor.acceptOrder(done.orderIds[0]!);
    const offer = await w2.harbor.reportShortage(done.orderIds[0]!, ITEM.sparkling, "Shelf empty");
    expect(offer.proposedItemId).toBe(ITEM.cava);
    await w2.harbor.updateListing(ITEM.cava, { active: false }, 1);
    expect(await code(w2.api.decideSubstitution(offer.id, true, offer.version))).toBe("AVAILABILITY_CHANGED");
  });
});

describe("provider notifications and team (SCR-PA-020/022, SCR-PR-022/024)", () => {
  it("a partner hears about its own new orders and customer decisions, not its own actions or other stores", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(w.api, "feed");
    const orderId = done.orderIds[0]!;

    let feed = await w.harbor.listNotifications();
    expect(feed.items.map((n) => n.type)).toEqual(["order_created"]);
    expect(feed.items[0]).toMatchObject({ href: `/orders/${orderId}`, read: false });
    expect((await w.gaslamp.listNotifications()).items).toEqual([]);

    await w.harbor.acceptOrder(orderId);
    const sub = await w.harbor.reportShortage(orderId, ITEM.sparkling, "Shelf empty");
    await w.api.decideSubstitution(sub.id, true, sub.version);
    feed = await w.harbor.listNotifications();
    expect(feed.items.map((n) => n.type)).toEqual(["substitution_approved", "order_created"]);
    expect(feed.unread).toBe(2);

    feed = await w.harbor.markNotificationsRead(feed.items[0]!.sequence);
    expect(feed.unread).toBe(0);
    expect(await code(w.api.ops(ACTOR.driverA).listNotifications())).toBe("FORBIDDEN_SCOPE");
  });

  it("team lists only the caller's organization", async () => {
    const w = world();
    const team = await w.harbor.listTeam();
    expect(team.map((a) => a.id)).toEqual([ACTOR.partnerHarbor]);
    expect((await w.admin.listTeam()).map((a) => a.id)).toEqual([ACTOR.orgAdmin]);
  });
});

describe("provider event views (SCR-PR-013/014/019)", () => {
  it("providers see only events they supply, with their change requests, but not the organizer's chat", async () => {
    const w = world();
    const d = await w.api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await w.api.addEventDraftToCart(d.id);
    await checkoutAll(w.api, "ev");
    // A professional hears about the booking, not the service order behind it.
    const proFeed = (await w.bartender.listNotifications()).items;
    expect(proFeed.map((n) => n.type)).toEqual(["booking_pending"]);
    expect(proFeed[0]!.href).toMatch(/^\/bookings\//);
    const [event] = await w.api.listEvents();
    const orders = (await w.api.listOrders()).filter((o) => event!.orderIds.includes(o.id));
    const providers = new Set(orders.map((o) => o.providerId));
    await w.api.proposeEventRevision(event!.id, {
      baseVersion: 1,
      details: { ...event!.details, guestCount: 40 },
      note: "",
    });

    for (const ops of [w.harbor, w.gaslamp, w.bartender]) {
      const me = await ops.me();
      const supplies = providers.has(me.organizationId!);
      expect((await ops.listEvents()).length, me.name).toBe(supplies ? 1 : 0);
      expect((await ops.listEventRevisions()).length, me.name).toBe(supplies ? 1 : 0);
      if (supplies) expect(await code(ops.listEventMessages(event!.id))).toBe("FORBIDDEN_SCOPE");
      expect(await code(ops.decideEventRevision("x", true, ""))).toBe("FORBIDDEN_SCOPE");
    }
  });

  it("a saved v6 world loads with empty listings and read state", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const v6 = JSON.parse(w.api.exportState()) as Record<string, unknown>;
    delete v6.listings;
    delete v6.opsReadSeq;
    v6.v = 6;
    const loaded = createMockApi({
      now: () => NOW,
      storage: { load: () => JSON.stringify(v6), save: () => {} },
    });
    expect((await loaded.getCart()).lines).toHaveLength(1);
    expect((await loaded.ops(ACTOR.partnerHarbor).listListings())[0]!.version).toBe(1);
    expect(JSON.parse(loaded.exportState()).v).toBe(7);
  });
});
