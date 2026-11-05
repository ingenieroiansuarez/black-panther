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

function world() {
  const api = createMockApi({ now: () => NOW });
  return {
    api,
    harbor: api.ops(ACTOR.partnerHarbor),
    admin: api.ops(ACTOR.orgAdmin),
    dispatcher: api.ops(ACTOR.dispatcher),
    support: api.ops(ACTOR.support),
    driver: api.ops(ACTOR.driverA),
  };
}

describe("platform notifications (SCR-AD-025)", () => {
  it("each platform role hears what it must act on, and nothing else", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(w.api, "plat");
    const orderId = done.orderIds[0]!;
    await w.harbor.acceptOrder(orderId);
    await w.harbor.startPreparing(orderId);
    await w.harbor.markReady(orderId);
    await w.api.openTicket({ orderId, message: "One bottle is missing from my bag" });

    const types = async (ops: typeof w.admin) => (await ops.listNotifications()).items.map((n) => n.type);
    expect(await types(w.dispatcher)).toEqual(["delivery_created"]);
    expect(await types(w.support)).toEqual(["ticket_opened"]);
    expect(await types(w.admin)).toEqual(["ticket_opened", "delivery_created"]);
    const feed = await w.dispatcher.listNotifications();
    expect(feed.items[0]).toMatchObject({ href: "/dispatch", aggregateType: "DELIVERY", read: false });
    expect((await w.dispatcher.markNotificationsRead(feed.items[0]!.sequence)).unread).toBe(0);
    // Read state is per person.
    expect((await w.admin.listNotifications()).unread).toBe(2);
    expect(await code(w.driver.listNotifications())).toBe("FORBIDDEN_SCOPE");
  });
});

describe("directory and catalog moderation (SCR-AD-016..021)", () => {
  it("admin and support read the directory; others are refused", async () => {
    const w = world();
    const dir = await w.admin.listDirectory();
    expect(dir.actors.some((a) => a.id === ACTOR.driverA)).toBe(true);
    expect(dir.providers.map((p) => p.name)).toContain("Harbor Cellars (fictional)");
    expect((await w.support.listDirectory()).actors.length).toBe(dir.actors.length);
    expect(await code(w.dispatcher.listDirectory())).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.harbor.listDirectory())).toBe("FORBIDDEN_SCOPE");
  });

  it("the org admin can hide any listing but never set a provider's price", async () => {
    const w = world();
    expect((await w.admin.listListings()).length).toBeGreaterThan((await w.harbor.listListings()).length);
    expect(await code(w.admin.updateListing(ITEM.sparkling, { priceMinor: 100 }, 1))).toBe("FORBIDDEN_SCOPE");
    const hidden = await w.admin.updateListing(ITEM.sparkling, { active: false }, 1);
    expect(hidden).toMatchObject({ active: false, version: 2 });
    expect((await w.api.listCatalog()).some((c) => c.id === ITEM.sparkling)).toBe(false);
    expect(await code(w.dispatcher.updateListing(ITEM.sparkling, { active: true }, 2))).toBe(
      "FORBIDDEN_SCOPE"
    );
    const [entry] = await w.admin.listAudit(1);
    expect(entry).toMatchObject({ eventType: "catalog.listing_updated", actorId: ACTOR.orgAdmin });
  });
});
