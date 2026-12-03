import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { NotificationFeed } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);

async function customer() {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test customer')", [id]);
  await db.query(
    "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, NULL, 'CUSTOMER')",
    [randomUUID(), id]
  );
  const token = await api.signIn(id);
  const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    api.call(method, path, {
      token,
      ...(body !== undefined ? { body } : {}),
      ...(headers ? { headers } : {}),
    });
  return { id, token, call };
}

async function buy(who: Awaited<ReturnType<typeof customer>>) {
  const address = (
    await who.call("POST", "/addresses", {
      label: "Home",
      line1: "1 Test Way",
      city: "San Diego",
      postalCode: "92101",
    })
  ).body.data.id;
  await who.call("POST", "/cart/lines", { itemId: ITEM.tequila, quantity: 1 });
  const cart = (await who.call("GET", "/cart")).body.data;
  const cs = await who.call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l: { id: string }) => l.id), mode: "COMBINED" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await who.call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    {
      addressId: address,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  return done.body.data.orderIds[0] as string;
}

const staff = async (actor: string, method: string, path: string, body?: unknown) =>
  api.call(method, path, { token: await api.signIn(actor), ...(body !== undefined ? { body } : {}) });

const feedOf = async (call: (m: string, p: string, b?: unknown) => Promise<{ body: { data?: unknown } }>) =>
  NotificationFeed.parse((await call("GET", "/notifications")).body.data);

beforeEach(async () => {
  await db.query("UPDATE inventory_levels SET available = 500 WHERE available IS NOT NULL");
});

describe("notifications", () => {
  it("a customer hears what others did to their own orders, and keeps their own read state", async () => {
    const a = await customer();
    const b = await customer();
    const orderId = await buy(a);
    await buy(b);
    await staff(ACTOR.partnerHarbor, "POST", `/partner/orders/${orderId}/accept`, {});
    const feed = await feedOf(a.call);
    expect(feed.items.map((n) => [n.type, n.aggregateId, n.href, n.read])).toEqual([
      ["order_accepted", orderId, `/orders/${orderId}`, false],
    ]);
    expect(feed.unread).toBe(1);
    // Placing the order is their own doing; another customer's order is not theirs to hear about.
    expect((await feedOf(b.call)).items).toEqual([]);

    expect((await a.call("POST", "/notifications/read", { upToSequence: -1 })).status).toBe(422);
    expect((await a.call("POST", "/notifications/read", {})).status).toBe(422);
    const read = NotificationFeed.parse(
      (await a.call("POST", "/notifications/read", { upToSequence: feed.items[0]!.sequence })).body.data
    );
    expect(read.unread).toBe(0);
    // Read state never moves back.
    const back = NotificationFeed.parse(
      (await a.call("POST", "/notifications/read", { upToSequence: 0 })).body.data
    );
    expect(back.unread).toBe(0);
    // The store heard about both new orders; its own acceptance is not news to it.
    const store = NotificationFeed.parse(
      (await staff(ACTOR.partnerHarbor, "GET", "/notifications")).body.data
    );
    expect(store.items.filter((n) => n.aggregateId === orderId).map((n) => n.type)).toEqual([
      "order_created",
    ]);
  });

  it("credits each command to whoever ran it, even when clients reuse a correlation id", async () => {
    const a = await customer();
    const cid = `shared-${randomUUID()}`;
    const orderId = await buy(a);
    // The customer's own command goes first under that id.
    await a.call("POST", "/tickets", { orderId: null, message: "Hello" }, { "x-correlation-id": cid });
    // A store's command sharing the customer's correlation id is still the store's.
    await api.call("POST", `/partner/orders/${orderId}/accept`, {
      token: await api.signIn(ACTOR.partnerHarbor),
      body: {},
      headers: { "x-correlation-id": cid },
    });
    const feed = await feedOf(a.call);
    expect(feed.items.filter((n) => n.aggregateId === orderId).map((n) => n.type)).toContain(
      "order_accepted"
    );
  });

  it("a store member who orders as a customer is a customer to their own store", async () => {
    const id = randomUUID();
    const asCustomer = randomUUID();
    await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Two hats')", [id]);
    await db.query(
      `INSERT INTO memberships (id, user_id, organization_id, role) VALUES
         ($1, $3, NULL, 'CUSTOMER'),
         ($2, $3, (SELECT provider_id FROM catalog_items WHERE id = $4), 'PARTNER_STAFF')`,
      [asCustomer, randomUUID(), id, ITEM.tequila]
    );
    const token = await api.signIn(id, asCustomer);
    const who = {
      id,
      token,
      call: (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
        api.call(method, path, {
          token,
          ...(body !== undefined ? { body } : {}),
          ...(headers ? { headers } : {}),
        }),
    };
    const orderId = await buy(who);
    const store = NotificationFeed.parse(
      (await staff(ACTOR.partnerHarbor, "GET", "/notifications")).body.data
    );
    expect(store.items.filter((n) => n.aggregateId === orderId).map((n) => n.type)).toEqual([
      "order_created",
    ]);
  });

  it("never carries what people wrote; roles without a feed are refused", async () => {
    const a = await customer();
    const t = (await a.call("POST", "/tickets", { orderId: null, message: "My secret question" })).body.data;
    const support = (await staff(ACTOR.support, "GET", "/notifications")).body.data;
    expect(support.items.find((n: { aggregateId: string }) => n.aggregateId === t.id)).toMatchObject({
      type: "ticket_opened",
      href: "/support",
    });
    await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/assign`);
    await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/messages`, {
      message: "Secret agent answer",
      waitForCustomer: true,
    });
    const mine = await feedOf(a.call);
    expect(mine.items.map((n) => n.type)).toEqual(["ticket_agent_replied"]);
    expect(JSON.stringify([support, mine])).not.toMatch(/[Ss]ecret/);
    expect((await staff(ACTOR.driverA, "GET", "/notifications")).body.error?.code).toBe("FORBIDDEN_SCOPE");
    expect((await staff(ACTOR.driverA, "POST", "/notifications/read", { upToSequence: 1 })).status).toBe(403);
    expect((await api.call("GET", "/notifications")).status).toBe(401);
  });

  it("an event's history is its organizer's alone", async () => {
    const a = await customer();
    const b = await customer();
    const unknown = randomUUID();
    expect((await a.call("GET", `/events/${unknown}/timeline`)).status).toBe(404);
    expect((await a.call("GET", "/events/not-a-uuid/timeline")).status).toBe(422);
    expect((await staff(ACTOR.orgAdmin, "GET", `/events/${unknown}/timeline`)).status).toBe(403);
    // A real event: drafted from the package and bought.
    const draft = (await a.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data;
    const start = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await a.call("PUT", `/event-drafts/${draft.id}`, { ...draft, dateTime: start });
    await a.call("POST", `/event-drafts/${draft.id}/cart`);
    await buyCart(a);
    const event = (await a.call("GET", "/events")).body.data[0];
    const tl = (await a.call("GET", `/events/${event.id}/timeline`)).body.data;
    expect(tl.map((x: { type: string }) => x.type)).toContain("event_confirmed");
    expect(tl.every((x: { by: string }) => ["ORGANIZER", "TEAM", "PROVIDER"].includes(x.by))).toBe(true);
    expect((await b.call("GET", `/events/${event.id}/timeline`)).status).toBe(404);
  });
});

async function buyCart(who: Awaited<ReturnType<typeof customer>>) {
  const address = (
    await who.call("POST", "/addresses", {
      label: "Home",
      line1: "1 Test Way",
      city: "San Diego",
      postalCode: "92101",
    })
  ).body.data.id;
  const cart = (await who.call("GET", "/cart")).body.data;
  const cs = await who.call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l: { id: string }) => l.id), mode: "COMBINED" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await who.call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    {
      addressId: address,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  expect(done.body.data?.state, JSON.stringify(done.body)).toMatch(/COMPLETED/);
}
