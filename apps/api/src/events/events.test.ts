import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { Booking, Cart, EventDraft, EventMessage, EventRecord, Order, Wallet } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);
const ASAP = { kind: "ASAP", timeZone: "America/Los_Angeles" } as const;

const tokens = new Map<string, string>();
const as = async (actorId: string) => {
  if (!tokens.has(actorId)) tokens.set(actorId, await api.signIn(actorId));
  return tokens.get(actorId)!;
};
const ops = async (actorId: string, method: string, path: string, body?: unknown) =>
  api.call(method, path, { token: await as(actorId), ...(body !== undefined ? { body } : {}) });

/** A new customer with one address: their id, token, address and a caller bound to their token. */
async function customer() {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test organizer')", [id]);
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
  const address = (
    await call("POST", "/addresses", {
      label: "Home",
      line1: "1 Test Way",
      city: "San Diego",
      postalCode: "92101",
    })
  ).body.data.id as string;
  return { id, token, address, call };
}
type Customer = Awaited<ReturnType<typeof customer>>;

/** Next week at 8 PM UTC, a whole hour so booking times compare exactly. */
const nextWeek = () => {
  const d = new Date(Date.now() + 7 * 86_400_000);
  d.setUTCHours(20, 0, 0, 0);
  return d.toISOString();
};

/** A complete Rooftop Night draft (30 guests, 4 hours, DJ), dated next week. */
async function rooftopDraft(who: Customer) {
  const d = EventDraft.parse(
    (await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data
  );
  return EventDraft.parse(
    (await who.call("PUT", `/event-drafts/${d.id}`, { ...d, dateTime: nextWeek() })).body.data
  );
}

async function checkout(who: Customer, lineIds: string[], mode: "COMBINED" | "PARTIAL" = "COMBINED") {
  const cart = Cart.parse((await who.call("GET", "/cart")).body.data);
  const cs = await who.call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: lineIds, mode },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await who.call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    { addressId: who.address, window: ASAP, paymentMethod: "SIM_CARD_OK" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  expect(done.body.data?.state, JSON.stringify(done.body)).toMatch(/COMPLETED/);
  return done.body.data.orderIds as string[];
}

/** Buys a whole Rooftop Night; returns the customer, the event and its orders. */
async function rooftopEvent() {
  const who = await customer();
  const d = await rooftopDraft(who);
  const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
  const orderIds = await checkout(
    who,
    cart.lines.map((l) => l.id)
  );
  const [event] = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
  return { who, draft: d, event: event!, orderIds };
}

beforeEach(async () => {
  // Drafts follow the shelf; keep every bottle in stock so each test sees the same drafts.
  await db.query("UPDATE inventory_levels SET available = 500 WHERE available IS NOT NULL");
});

describe("event drafts", () => {
  it("a package draft lists the package's needs and asks only for what it lacks", async () => {
    const who = await customer();
    const res = await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop });
    expect(res.status).toBe(201);
    const d = EventDraft.parse(res.body.data);
    expect(d).toMatchObject({ title: "Rooftop Night", guestCount: 30, venue: "Rooftop", source: "WIZARD" });
    expect(d.missingFields).toEqual(["dateTime"]);
    expect(d.items.map((i) => [i.referenceId, i.quantity])).toEqual([
      [ITEM.bartender, 4],
      [ITEM.sparkling, 6],
      [ITEM.ice, 3],
      [ITEM.tonic, 2],
      [ITEM.dj, 4],
    ]);
    // An empty wizard draft and an unknown package.
    const blank = EventDraft.parse((await who.call("POST", "/event-drafts", {})).body.data);
    expect(blank.missingFields).toEqual(["title", "dateTime", "guestCount", "venue"]);
    expect((await who.call("POST", "/event-drafts", { packageId: randomUUID() })).body.error?.code).toBe(
      "RESOURCE_NOT_FOUND"
    );
  });

  it("a sold-out bottle is swapped for a similar one in stock, and the draft says so", async () => {
    const who = await customer();
    await db.query("UPDATE inventory_levels SET available = 0 WHERE item_id = $1", [ITEM.sparkling]);
    const d = EventDraft.parse(
      (await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data
    );
    expect(d.items.find((i) => i.kind === "PRODUCT")?.referenceId).toBe(ITEM.cava);
    expect(d.assumptions).toContain("estimate.swappedForStock");
  });

  it("Panther AI's stand-in drafts from a prompt; an empty prompt is refused", async () => {
    const who = await customer();
    const res = await who.call("POST", "/event-drafts/from-prompt", {
      prompt: "Rooftop birthday for 30 guests on Saturday",
      locale: "en",
    });
    expect(res.status).toBe(201);
    const d = EventDraft.parse(res.body.data);
    expect(d).toMatchObject({ source: "AI", guestCount: 30, missingFields: [] });
    expect(d.assumptions).toEqual(expect.arrayContaining(["estimate.duration4h", "estimate.start8pm"]));
    const empty = await who.call("POST", "/event-drafts/from-prompt", { prompt: "   ", locale: "en" });
    expect(empty.body.error?.code).toBe("VALIDATION_FAILED");
  });

  it("saving recomputes the missing fields; the quote comes from live prices; drafts are private", async () => {
    const who = await customer();
    const d = await rooftopDraft(who);
    expect(d.missingFields).toEqual([]);
    const tampered = await who.call("PUT", `/event-drafts/${d.id}`, {
      ...d,
      missingFields: ["title"],
      title: "",
    });
    expect(EventDraft.parse(tampered.body.data).missingFields).toEqual(["title"]);
    await who.call("PUT", `/event-drafts/${d.id}`, d);
    // The body's id must be the address's id.
    expect(
      (await who.call("PUT", `/event-drafts/${d.id}`, { ...d, id: randomUUID() })).body.error?.code
    ).toBe("VALIDATION_FAILED");
    const q = (await who.call("GET", `/event-drafts/${d.id}/quote`)).body.data;
    expect(q).toMatchObject({ draftId: d.id, missingFields: [], overLimit: [], confirmable: true });
    expect(q.lines).toHaveLength(5);
    expect(q.total.minorUnits).toBe(
      q.lines.reduce((n: number, l: { total: { minorUnits: number } }) => n + l.total.minorUnits, 0)
    );
    // Another customer, and staff, see nothing of it.
    const other = await customer();
    for (const path of [`/event-drafts/${d.id}`, `/event-drafts/${d.id}/quote`])
      expect((await other.call("GET", path)).body.error?.code).toBe("RESOURCE_NOT_FOUND");
    expect((await other.call("POST", `/event-drafts/${d.id}/cart`)).body.error?.code).toBe(
      "RESOURCE_NOT_FOUND"
    );
    expect((await ops(ACTOR.orgAdmin, "GET", `/event-drafts/${d.id}`)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
  });

  it("only a complete draft goes in the cart, and never above the per-line limit", async () => {
    const who = await customer();
    const blank = EventDraft.parse(
      (await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data
    );
    const incomplete = await who.call("POST", `/event-drafts/${blank.id}/cart`);
    expect(incomplete.body.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { missingFields: ["dateTime"] },
    });
    const d = await rooftopDraft(who);
    await who.call("POST", "/cart/lines", { itemId: ITEM.ice, quantity: 97 });
    const q = (await who.call("GET", `/event-drafts/${d.id}/quote`)).body.data;
    expect(q).toMatchObject({ overLimit: [ITEM.ice], confirmable: false });
    const over = await who.call("POST", `/event-drafts/${d.id}/cart`);
    expect(over.body.error).toMatchObject({ code: "VALIDATION_FAILED", details: { overLimit: [ITEM.ice] } });
    expect(Cart.parse((await who.call("GET", "/cart")).body.data).lines).toHaveLength(1);
  });
});

describe("the event workspace", () => {
  it("buying the draft opens the event, and its services are booked for the event's start", async () => {
    const { who, draft, event, orderIds } = await rooftopEvent();
    expect(event).toMatchObject({ draftId: draft.id, state: "CONFIRMED", version: 1, ownerId: who.id });
    expect(event.details).toMatchObject({ title: "Rooftop Night", dateTime: draft.dateTime, guestCount: 30 });
    expect(event.orderIds).toEqual([...orderIds].sort());
    expect(event.tasks.map((t) => [t.key, t.done])).toEqual([
      ["event.task.venueAccess", false],
      ["event.task.guestList", false],
      ["event.task.menu", false],
      ["event.task.dayOfContact", false],
    ]);
    const orders = await Promise.all(
      orderIds.map(async (o) => Order.parse((await who.call("GET", `/orders/${o}`)).body.data))
    );
    expect(event.quoteTotal.minorUnits).toBe(orders.reduce((n, o) => n + o.total.minorUnits, 0));
    const bookings = (
      await Promise.all(
        orderIds.map(async (o) =>
          Booking.array().parse((await who.call("GET", `/orders/${o}/bookings`)).body.data)
        )
      )
    ).flat();
    expect(bookings.map((b) => [b.itemId, b.start, b.hours]).sort()).toEqual(
      [
        [ITEM.bartender, draft.dateTime, 4],
        [ITEM.dj, draft.dateTime, 4],
      ].sort()
    );
    expect((await who.call("GET", `/events/${event.id}`)).body.data).toEqual(event);
    // The cart forgets which lines came from the draft once they are bought.
    const links = await db.query("SELECT draft_lines FROM carts WHERE user_id = $1", [who.id]);
    expect(links.rows[0]!.draft_lines).toEqual({});
  });

  it("a later partial checkout of the same draft links its orders to the event already open", async () => {
    const who = await customer();
    const d = await rooftopDraft(who);
    const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
    const drinks = cart.lines.filter((l) => l.kind === "PRODUCT").map((l) => l.id);
    const first = await checkout(who, drinks, "PARTIAL");
    let [event] = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
    expect(event!.orderIds).toEqual([...first].sort());
    const rest = Cart.parse((await who.call("GET", "/cart")).body.data).lines.map((l) => l.id);
    const second = await checkout(who, rest);
    const events = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
    expect(events).toHaveLength(1);
    [event] = events;
    expect(event!.orderIds).toEqual([...first, ...second].sort());
    expect(event!.version).toBe(1);
    const topics = await db.query("SELECT topic FROM outbox WHERE aggregate_id = $1 ORDER BY sequence", [
      event!.id,
    ]);
    expect(topics.rows.map((r) => r.topic)).toEqual(["event.confirmed", "event.orders_linked"]);
  });

  it("the organizer ticks the checklist without changing the event version; others cannot", async () => {
    const { who, event } = await rooftopEvent();
    const task = event.tasks[1]!;
    const done = EventRecord.parse(
      (await who.call("PUT", `/events/${event.id}/tasks/${task.id}`, { done: true })).body.data
    );
    expect(done.tasks[1]).toMatchObject({ id: task.id, done: true, doneAt: expect.any(String) });
    expect(done.version).toBe(1);
    const undone = EventRecord.parse(
      (await who.call("PUT", `/events/${event.id}/tasks/${task.id}`, { done: false })).body.data
    );
    expect(undone.tasks[1]).toEqual({ id: task.id, key: task.key, done: false });
    expect(
      (await who.call("PUT", `/events/${event.id}/tasks/${randomUUID()}`, { done: true })).body.error?.code
    ).toBe("RESOURCE_NOT_FOUND");
    const other = await customer();
    for (const res of [
      await other.call("GET", `/events/${event.id}`),
      await other.call("PUT", `/events/${event.id}/tasks/${task.id}`, { done: true }),
      await other.call("GET", `/events/${event.id}/messages`),
      await other.call("POST", `/events/${event.id}/messages`, { body: "hi" }),
    ])
      expect(res.body.error?.code).toBe("RESOURCE_NOT_FOUND");
    expect(EventRecord.array().parse((await other.call("GET", "/events")).body.data)).toEqual([]);
  });

  it("the organizer and the events team chat; providers cannot read it; the journal keeps no text", async () => {
    const { who, event } = await rooftopEvent();
    const mine = await who.call("POST", `/events/${event.id}/messages`, { body: "  Can we start at 7?  " });
    expect(EventMessage.parse(mine.body.data)).toMatchObject({
      author: "ORGANIZER",
      authorId: who.id,
      body: "Can we start at 7?",
    });
    expect((await who.call("POST", `/events/${event.id}/messages`, { body: "   " })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    expect(
      (await who.call("POST", `/events/${event.id}/messages`, { body: "x".repeat(1001) })).body.error?.code
    ).toBe("VALIDATION_FAILED");
    const reply = await ops(ACTOR.orgAdmin, "POST", `/partner/events/${event.id}/messages`, {
      body: "Yes, noted.",
    });
    expect(EventMessage.parse(reply.body.data)).toMatchObject({ author: "TEAM", authorId: ACTOR.orgAdmin });
    const thread = (await who.call("GET", `/events/${event.id}/messages`)).body.data;
    expect(thread.map((m: EventMessage) => [m.author, m.body])).toEqual([
      ["ORGANIZER", "Can we start at 7?"],
      ["TEAM", "Yes, noted."],
    ]);
    expect((await ops(ACTOR.support, "GET", `/partner/events/${event.id}/messages`)).body.data).toEqual(
      thread
    );
    expect(
      (await ops(ACTOR.partnerHarbor, "GET", `/partner/events/${event.id}/messages`)).body.error?.code
    ).toBe("FORBIDDEN_SCOPE");
    for (const actor of [ACTOR.support, ACTOR.partnerHarbor])
      expect(
        (await ops(actor, "POST", `/partner/events/${event.id}/messages`, { body: "hi" })).body.error?.code
      ).toBe("FORBIDDEN_SCOPE");
    const logged = await db.query(
      "SELECT payload::text AS p FROM outbox WHERE aggregate_id = $1 AND topic = 'event.message_posted'",
      [event.id]
    );
    expect(logged.rows).toHaveLength(2);
    for (const r of logged.rows) expect(r.p).not.toMatch(/start at 7|noted/);
  });
});

describe("an event's purchases stay its own", () => {
  it("a plain purchase from the same store gets its own order and survives the event's cancellation", async () => {
    const who = await customer();
    await who.call("POST", "/cart/lines", { itemId: ITEM.tequila, quantity: 1 });
    const d = await rooftopDraft(who);
    const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
    const orderIds = await checkout(
      who,
      cart.lines.map((l) => l.id)
    );
    const [event] = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
    const orders = await Promise.all(
      orderIds.map(async (o) => Order.parse((await who.call("GET", `/orders/${o}`)).body.data))
    );
    const tequila = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.tequila))!;
    expect(tequila.lines).toHaveLength(1);
    expect(event!.orderIds).not.toContain(tequila.id);
    expect(event!.orderIds).toHaveLength(orderIds.length - 1);
    await ops(ACTOR.orgAdmin, "POST", `/partner/events/${event!.id}/cancel`, { reason: "Storm" });
    expect((await who.call("GET", `/orders/${tequila.id}`)).body.data.state).toBe("CREATED");
  });

  it("an event's lines never merge with a plain purchase or another event", async () => {
    const who = await customer();
    const d = await rooftopDraft(who);
    await who.call("POST", `/event-drafts/${d.id}/cart`);
    const more = await who.call("POST", "/cart/lines", { itemId: ITEM.ice, quantity: 1 });
    expect(more.body.error).toMatchObject({ code: "VALIDATION_FAILED", details: { itemId: ITEM.ice } });
    const other = await rooftopDraft(who);
    const overlap = await who.call("POST", `/event-drafts/${other.id}/cart`);
    expect(overlap.body.error?.code).toBe("VALIDATION_FAILED");
    expect(overlap.body.error?.details.inCart).toEqual(
      expect.arrayContaining([ITEM.bartender, ITEM.sparkling, ITEM.ice, ITEM.tonic, ITEM.dj])
    );
    // A plain line already in the cart blocks a draft that holds the same item, too.
    const shopper = await customer();
    await shopper.call("POST", "/cart/lines", { itemId: ITEM.ice, quantity: 2 });
    const d2 = await rooftopDraft(shopper);
    expect((await shopper.call("POST", `/event-drafts/${d2.id}/cart`)).body.error?.details).toEqual({
      inCart: [ITEM.ice],
    });
  });

  it("a cancelled event's remaining lines can't be bought, and nothing is charged", async () => {
    const who = await customer();
    const d = await rooftopDraft(who);
    const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
    await checkout(
      who,
      cart.lines.filter((l) => l.kind === "PRODUCT").map((l) => l.id),
      "PARTIAL"
    );
    const [event] = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
    await ops(ACTOR.orgAdmin, "POST", `/partner/events/${event!.id}/cancel`, { reason: "Storm" });
    const rest = Cart.parse((await who.call("GET", "/cart")).body.data);
    const cs = await who.call(
      "POST",
      "/checkout/sessions",
      { cartId: rest.id, selectedLineIds: rest.lines.map((l) => l.id), mode: "COMBINED" },
      { "idempotency-key": `k-${randomUUID()}` }
    );
    const ledgerBefore = await db.query("SELECT count(*)::int AS n FROM ledger_transactions");
    const res = await who.call(
      "POST",
      `/checkout/sessions/${cs.body.data.id}/confirm`,
      { addressId: who.address, window: ASAP, paymentMethod: "SIM_CARD_OK" },
      { "idempotency-key": `k-${randomUUID()}` }
    );
    expect(res.body.error).toMatchObject({ code: "INVALID_TRANSITION", details: { eventId: event!.id } });
    expect(Cart.parse((await who.call("GET", "/cart")).body.data).lines).toHaveLength(rest.lines.length);
    expect((await db.query("SELECT count(*)::int AS n FROM ledger_transactions")).rows[0]!.n).toBe(
      ledgerBefore.rows[0]!.n
    );
  });
});

describe("the events team", () => {
  it("the team sees every event; a provider only those it has an order on; a driver none", async () => {
    const { event } = await rooftopEvent();
    const ids = async (actorId: string) =>
      EventRecord.array()
        .parse((await ops(actorId, "GET", "/partner/events")).body.data)
        .map((e) => e.id);
    expect(await ids(ACTOR.orgAdmin)).toContain(event.id);
    expect(await ids(ACTOR.support)).toContain(event.id);
    expect(await ids(ACTOR.partnerHarbor)).toContain(event.id);
    expect(await ids(ACTOR.bartender1)).toContain(event.id);
    // Gaslamp sells nothing in this package.
    const gaslamp = await ids(ACTOR.partnerGaslamp);
    const anyGaslampOrder = await db.query(
      "SELECT 1 FROM orders WHERE id = ANY($1::uuid[]) AND provider_id = (SELECT provider_id FROM catalog_items WHERE id = $2)",
      [event.orderIds, ITEM.tonic]
    );
    if (!anyGaslampOrder.rowCount) expect(gaslamp).not.toContain(event.id);
    expect((await ops(ACTOR.driverA, "GET", "/partner/events")).body.error?.code).toBe("FORBIDDEN_SCOPE");
  });

  it("the team moves the event forward; a cancel goes through its own command; partners cannot move it", async () => {
    const { event } = await rooftopEvent();
    const path = `/partner/events/${event.id}/advance`;
    expect((await ops(ACTOR.partnerHarbor, "POST", path, { to: "PREPARING" })).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    expect((await ops(ACTOR.orgAdmin, "POST", path, { to: "CANCELLED" })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    expect((await ops(ACTOR.orgAdmin, "POST", path, { to: "LIVE" })).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
    expect((await ops(ACTOR.orgAdmin, "POST", path, { to: "NOPE" })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    const preparing = EventRecord.parse(
      (await ops(ACTOR.orgAdmin, "POST", path, { to: "PREPARING" })).body.data
    );
    expect(preparing).toMatchObject({ state: "PREPARING", version: 1 });
    expect((await ops(ACTOR.orgAdmin, "POST", path, { to: "LIVE" })).body.data.state).toBe("LIVE");
    expect((await ops(ACTOR.orgAdmin, "POST", path, { to: "COMPLETED" })).body.data.state).toBe("COMPLETED");
    // A finished event's chat is closed.
    const closed = await ops(ACTOR.orgAdmin, "POST", `/partner/events/${event.id}/messages`, {
      body: "Thanks!",
    });
    expect(closed.body.error?.code).toBe("INVALID_TRANSITION");
    expect(
      (await ops(ACTOR.orgAdmin, "POST", `/partner/events/${randomUUID()}/advance`, { to: "PREPARING" })).body
        .error?.code
    ).toBe("RESOURCE_NOT_FOUND");
  });

  it("cancelling the event cancels and refunds every open order, its bookings and its stock", async () => {
    const { who, event, orderIds } = await rooftopEvent();
    const shelf = async () =>
      (await db.query("SELECT available FROM inventory_levels WHERE item_id = $1", [ITEM.sparkling])).rows[0]!
        .available;
    const before = await shelf();
    const path = `/partner/events/${event.id}/cancel`;
    expect((await ops(ACTOR.orgAdmin, "POST", path, { reason: "  " })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    expect((await ops(ACTOR.support, "POST", path, { reason: "Rain" })).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    const res = await ops(ACTOR.orgAdmin, "POST", path, { reason: "Venue closed for storm" });
    expect(EventRecord.parse(res.body.data).state).toBe("CANCELLED");
    for (const o of orderIds) {
      const order = Order.parse((await who.call("GET", `/orders/${o}`)).body.data);
      expect(order.state).toBe("CANCELLED");
      for (const b of Booking.array().parse((await who.call("GET", `/orders/${o}/bookings`)).body.data))
        expect(b.state).toBe("CANCELLED");
    }
    expect(await shelf()).toBe(before + 6);
    const wallet = Wallet.parse((await who.call("GET", "/wallet")).body.data);
    expect(wallet.entries.filter((e) => e.kind === "REFUND")).toHaveLength(orderIds.length);
    // Done is done: no second cancel, no more chat.
    expect((await ops(ACTOR.orgAdmin, "POST", path, { reason: "Again" })).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
    expect((await who.call("POST", `/events/${event.id}/messages`, { body: "Why?" })).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
  });

  it("an event whose order is already ready to go cannot be cancelled, and nothing changes", async () => {
    const { who, event, orderIds } = await rooftopEvent();
    const harborOrder = (
      await Promise.all(
        orderIds.map(async (o) => Order.parse((await who.call("GET", `/orders/${o}`)).body.data))
      )
    ).find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    await ops(ACTOR.partnerHarbor, "POST", `/partner/orders/${harborOrder.id}/accept`, {});
    await ops(ACTOR.partnerHarbor, "POST", `/partner/orders/${harborOrder.id}/preparing`, {});
    const ready = await ops(ACTOR.partnerHarbor, "POST", `/partner/orders/${harborOrder.id}/ready`, {});
    expect(ready.body.data?.state, JSON.stringify(ready.body)).toBe("READY");
    const res = await ops(ACTOR.orgAdmin, "POST", `/partner/events/${event.id}/cancel`, { reason: "Storm" });
    expect(res.body.error).toMatchObject({
      code: "INVALID_TRANSITION",
      details: { orderIds: [harborOrder.id] },
    });
    expect((await who.call("GET", `/events/${event.id}`)).body.data.state).toBe("CONFIRMED");
    for (const o of orderIds)
      expect((await who.call("GET", `/orders/${o}`)).body.data.state).not.toBe("CANCELLED");
  });
});
