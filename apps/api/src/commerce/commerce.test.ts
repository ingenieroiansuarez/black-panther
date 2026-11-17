import { randomUUID } from "node:crypto";
import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import { Booking, Cart, CheckoutSession, Order, Wallet } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";
import { post } from "./ledger";

const db = await demoDatabase();
const api = client((await startApi(db)).base);
const HOUR = 3_600_000;
const key = () => `test-${randomUUID()}`;
const ASAP = { kind: "ASAP", timeZone: "America/Los_Angeles" } as const;
const at = (hoursFromNow: number) =>
  ({
    kind: "SCHEDULED",
    start: new Date(Date.now() + hoursFromNow * HOUR).toISOString(),
    timeZone: "America/Los_Angeles",
  }) as const;

/** A new customer with one saved address, so each test starts from an empty cart and wallet. */
async function newCustomer() {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test customer')", [id]);
  await db.query(
    "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, NULL, 'CUSTOMER')",
    [randomUUID(), id]
  );
  const token = await api.signIn(id);
  const address = await api.call("POST", "/addresses", {
    token,
    body: { label: "Home", line1: "1 Test Way", city: "San Diego", postalCode: "92101" },
  });
  return { id, token, addressId: address.body.data.id as string };
}

const stock = async (itemId: string) =>
  (
    await db.query<{ available: number }>("SELECT available FROM inventory_levels WHERE item_id = $1", [
      itemId,
    ])
  ).rows[0]!.available;

async function fill(token: string, lines: [string, number][]): Promise<Cart> {
  let cart: Cart | undefined;
  for (const [itemId, quantity] of lines) {
    const r = await api.call("POST", "/cart/lines", { token, body: { itemId, quantity } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    cart = Cart.parse(r.body.data);
  }
  return cart!;
}

async function startCheckout(
  token: string,
  cart: Cart,
  lineIds = cart.lines.map((l) => l.id),
  mode = "COMBINED"
) {
  const r = await api.call("POST", "/checkout/sessions", {
    token,
    headers: { "idempotency-key": key() },
    body: { cartId: cart.id, selectedLineIds: lineIds, mode },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return CheckoutSession.parse(r.body.data);
}

async function confirm(
  token: string,
  sessionId: string,
  body: { addressId: string; paymentMethod?: string; window?: unknown },
  k = key()
) {
  return api.call("POST", `/checkout/sessions/${sessionId}/confirm`, {
    token,
    headers: { "idempotency-key": k },
    body: { window: ASAP, paymentMethod: "SIM_CARD_OK", ...body },
  });
}

/** Buys the lines and returns the orders created. */
async function buy(c: Awaited<ReturnType<typeof newCustomer>>, lines: [string, number][], extra = {}) {
  const cs = await startCheckout(c.token, await fill(c.token, lines));
  const r = await confirm(c.token, cs.id, { addressId: c.addressId, ...extra });
  expect(r.body.data?.state, JSON.stringify(r.body)).toBe("COMPLETED");
  return Promise.all(
    (r.body.data.orderIds as string[]).map(async (id) =>
      Order.parse((await api.call("GET", `/orders/${id}`, { token: c.token })).body.data)
    )
  );
}

const ledgerSums = async () =>
  (
    await db.query<{ transaction_id: string; total: string }>(
      "SELECT transaction_id, sum(amount_minor) AS total FROM ledger_postings GROUP BY transaction_id"
    )
  ).rows.filter((r) => Number(r.total) !== 0);

describe("cart", () => {
  it("adds, merges, changes and removes lines; prices and providers come from the catalog", async () => {
    const { token } = await newCustomer();
    expect(Cart.parse((await api.call("GET", "/cart", { token })).body.data).lines).toEqual([]);
    await fill(token, [
      [ITEM.sparkling, 2],
      [ITEM.sparkling, 1],
    ]);
    let cart = Cart.parse((await api.call("GET", "/cart", { token })).body.data);
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]).toMatchObject({ itemId: ITEM.sparkling, quantity: 3, selected: true });
    expect(cart.lines[0]!.priceSnapshot).toEqual({ currency: "USD", minorUnits: 3200 });
    const lineId = cart.lines[0]!.id;

    const patched = await api.call("PATCH", `/cart/lines/${lineId.toUpperCase()}`, {
      token,
      body: { quantity: 5, selected: false },
    });
    expect(patched.body.data.lines[0]).toMatchObject({ quantity: 5, selected: false });
    // Only quantity and selected are the customer's to change.
    const sneaky = await api.call("PATCH", `/cart/lines/${lineId}`, {
      token,
      body: { priceSnapshot: { minorUnits: 1 } },
    });
    expect(sneaky.body.error?.code).toBe("VALIDATION_FAILED");
    expect(
      (await api.call("PATCH", `/cart/lines/${lineId}`, { token, body: { quantity: 100 } })).status
    ).toBe(422);

    cart = Cart.parse((await api.call("DELETE", `/cart/lines/${lineId}`, { token })).body.data);
    expect(cart.lines).toEqual([]);
    expect((await api.call("DELETE", `/cart/lines/${lineId}`, { token })).status).toBe(404);
  });

  it("refuses packages, sold-out and hidden items, and unknown ids", async () => {
    const { token } = await newCustomer();
    const add = (itemId: string) => api.call("POST", "/cart/lines", { token, body: { itemId } });
    expect((await add(ITEM.rooftop)).body.error?.code).toBe("VALIDATION_FAILED");
    expect((await add(ITEM.champagne)).body.error?.code).toBe("AVAILABILITY_CHANGED");
    expect((await add("c0000000-0000-4000-8000-000000000999")).status).toBe(404);
    await db.query("UPDATE catalog_items SET active = false WHERE id = $1", [ITEM.ice]);
    expect((await add(ITEM.ice)).body.error?.code).toBe("AVAILABILITY_CHANGED");
    await db.query("UPDATE catalog_items SET active = true WHERE id = $1", [ITEM.ice]);
  });

  it("two changes at once both land: the cart is changed under its row lock", async () => {
    const { token } = await newCustomer();
    await Promise.all(
      [ITEM.sparkling, ITEM.tonic, ITEM.ice, ITEM.cava].map((itemId) =>
        api.call("POST", "/cart/lines", { token, body: { itemId } })
      )
    );
    const cart = Cart.parse((await api.call("GET", "/cart", { token })).body.data);
    expect(cart.lines).toHaveLength(4);
    expect(cart.version).toBe(4);
  });
});

describe("addresses", () => {
  it("Customer A starts with the simulator's saved address; new ones are validated", async () => {
    const token = await api.signIn(ACTOR.customerA);
    expect((await api.call("GET", "/addresses", { token })).body.data).toEqual(SEED_ADDRESSES);
    const bad = await api.call("POST", "/addresses", {
      token,
      body: { label: "Work", line1: "2 Test Way", city: "San Diego", postalCode: "9210" },
    });
    expect(bad.body.error?.details?.fields).toEqual(["postalCode"]);
  });
});

describe("checkout", () => {
  it("one checkout, two providers: two orders, stock reserved, cart emptied, card payment off the wallet history", async () => {
    const c = await newCustomer();
    const before = [await stock(ITEM.sparkling), await stock(ITEM.tonic)];
    const cart = await fill(c.token, [
      [ITEM.sparkling, 2],
      [ITEM.tonic, 3],
    ]);
    const cs = await startCheckout(c.token, cart);
    expect(cs).toMatchObject({ state: "AWAITING_PAYMENT", total: { minorUnits: 2 * 3200 + 3 * 1850 } });
    expect(cs.groups).toHaveLength(2);

    const r = await confirm(c.token, cs.id, { addressId: c.addressId });
    const done = CheckoutSession.parse(r.body.data);
    expect(done.state).toBe("COMPLETED");
    expect(done.orderIds).toHaveLength(2);
    expect([await stock(ITEM.sparkling), await stock(ITEM.tonic)]).toEqual([before[0]! - 2, before[1]! - 3]);
    expect((await api.call("GET", "/cart", { token: c.token })).body.data.lines).toEqual([]);

    const orders = Order.array().parse((await api.call("GET", "/orders", { token: c.token })).body.data);
    expect(orders.map((o) => o.id).sort()).toEqual([...done.orderIds].sort());
    expect(orders.every((o) => o.state === "CREATED" && o.addressId === c.addressId)).toBe(true);
    expect(Wallet.parse((await api.call("GET", "/wallet", { token: c.token })).body.data)).toEqual({
      balance: { currency: "USD", minorUnits: 0 },
      entries: [],
    });
    expect(await ledgerSums()).toEqual([]);
    const events = await db.query("SELECT topic FROM outbox WHERE aggregate_id = ANY($1::text[])", [
      [...done.orderIds, done.id],
    ]);
    expect(events.rows.map((e) => e.topic).sort()).toEqual([
      "checkout.updated",
      "order.created",
      "order.created",
    ]);
  });

  it("partial checkout keeps the lines left out", async () => {
    const c = await newCustomer();
    const cart = await fill(c.token, [
      [ITEM.cava, 1],
      [ITEM.ice, 1],
    ]);
    const cs = await startCheckout(c.token, cart, [cart.lines[0]!.id], "PARTIAL");
    const done = (await confirm(c.token, cs.id, { addressId: c.addressId })).body.data;
    expect(done).toMatchObject({ state: "PARTIALLY_COMPLETED", retainedLineIds: [cart.lines[1]!.id] });
    expect(
      (await api.call("GET", "/cart", { token: c.token })).body.data.lines.map((l: { id: string }) => l.id)
    ).toEqual([cart.lines[1]!.id]);
  });

  it("a declined card or a short wallet fails the session and changes nothing else", async () => {
    const c = await newCustomer();
    const cart = await fill(c.token, [[ITEM.cava, 2]]);
    const before = await stock(ITEM.cava);
    const declined = await confirm(c.token, (await startCheckout(c.token, cart)).id, {
      addressId: c.addressId,
      paymentMethod: "SIM_CARD_DECLINE",
    });
    expect(declined.body.data).toMatchObject({
      state: "FAILED",
      failureCode: "PAYMENT_SIMULATED_DECLINE",
      orderIds: [],
    });
    const short = await confirm(c.token, (await startCheckout(c.token, cart)).id, {
      addressId: c.addressId,
      paymentMethod: "SIM_WALLET",
    });
    expect(short.body.data).toMatchObject({ state: "FAILED", failureCode: "WALLET_INSUFFICIENT" });
    expect(await stock(ITEM.cava)).toBe(before);
    expect((await api.call("GET", "/cart", { token: c.token })).body.data.lines).toHaveLength(1);
    expect((await api.call("GET", "/orders", { token: c.token })).body.data).toEqual([]);
  });

  it("refuses a missing key, someone else's address, a past time and a closed session", async () => {
    const c = await newCustomer();
    const cs = await startCheckout(c.token, await fill(c.token, [[ITEM.ice, 1]]));
    const noKey = await api.call("POST", `/checkout/sessions/${cs.id}/confirm`, {
      token: c.token,
      body: { addressId: c.addressId, window: ASAP, paymentMethod: "SIM_CARD_OK" },
    });
    expect(noKey.body.error?.details?.fields).toEqual(["Idempotency-Key"]);
    expect((await confirm(c.token, cs.id, { addressId: SEED_ADDRESSES[0]!.id })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    expect((await confirm(c.token, cs.id, { addressId: c.addressId, window: at(-1) })).body.error?.code).toBe(
      "VALIDATION_FAILED"
    );
    expect(
      (await api.call("POST", `/checkout/sessions/${cs.id}/cancel`, { token: c.token })).body.data.state
    ).toBe("CANCELLED");
    expect((await confirm(c.token, cs.id, { addressId: c.addressId })).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
  });

  it("a retried confirmation, even sent twice at once, creates one set of orders and charges once", async () => {
    const c = await newCustomer();
    const cs = await startCheckout(c.token, await fill(c.token, [[ITEM.tonic, 1]]));
    const k = key();
    const [a, b] = await Promise.all([
      confirm(c.token, cs.id, { addressId: c.addressId }, k),
      confirm(c.token, cs.id, { addressId: c.addressId }, k),
    ]);
    expect(a.body).toEqual(b.body);
    expect([a.headers.get("idempotent-replayed"), b.headers.get("idempotent-replayed")].sort()).toEqual([
      null,
      "true",
    ]);
    expect((await api.call("GET", "/orders", { token: c.token })).body.data).toHaveLength(1);
    const charges = await db.query("SELECT 1 FROM ledger_transactions WHERE source_id = $1", [cs.id]);
    expect(charges.rowCount).toBe(1);
    // The same key for another request is a conflict, not a second order.
    const other = await confirm(c.token, cs.id, { addressId: c.addressId, paymentMethod: "SIM_WALLET" }, k);
    expect(other.body.error?.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("two customers racing for the last units: one order, the other is asked what to do, stock never negative", async () => {
    const [x, y] = [await newCustomer(), await newCustomer()];
    const left = await stock(ITEM.tequila);
    const sessions = await Promise.all(
      [x, y].map(async (c) => startCheckout(c.token, await fill(c.token, [[ITEM.tequila, left]])))
    );
    const results = await Promise.all(
      [x, y].map((c, i) => confirm(c.token, sessions[i]!.id, { addressId: c.addressId }))
    );
    expect(results.map((r) => r.body.data.state).sort()).toEqual(["COMPLETED", "REQUIRES_ACTION"]);
    const loser = results.find((r) => r.body.data.state === "REQUIRES_ACTION")!.body.data;
    expect(loser.issues[0]).toMatchObject({ code: "OUT_OF_STOCK", available: 0 });
    expect(await stock(ITEM.tequila)).toBe(0);

    // The loser removes the line; the session ends and the cart is empty.
    const who = results[0]!.body.data.state === "REQUIRES_ACTION" ? x : y;
    const resolved = await api.call(
      "POST",
      `/checkout/sessions/${loser.id}/issues/${loser.issues[0].lineId}`,
      {
        token: who.token,
        body: { action: "REMOVE" },
      }
    );
    expect(resolved.body.data.state).toBe("CANCELLED");
    expect((await api.call("GET", "/cart", { token: who.token })).body.data.lines).toEqual([]);
  });

  it("accepting what is left lowers the line to the units still available", async () => {
    const [x, y] = [await newCustomer(), await newCustomer()];
    const left = await stock(ITEM.barCart);
    const cart = await fill(y.token, [[ITEM.barCart, left]]);
    const cs = await startCheckout(y.token, cart);
    await buy(x, [[ITEM.barCart, 1]]);
    const r = await confirm(y.token, cs.id, { addressId: y.addressId });
    expect(r.body.data.issues).toEqual([
      { lineId: cart.lines[0]!.id, code: "AVAILABILITY_CHANGED", available: left - 1 },
    ]);
    const fixed = await api.call("POST", `/checkout/sessions/${cs.id}/issues/${cart.lines[0]!.id}`, {
      token: y.token,
      body: { action: "ACCEPT_AVAILABLE" },
    });
    expect(fixed.body.data.state).toBe("AWAITING_PAYMENT");
    expect((await confirm(y.token, cs.id, { addressId: y.addressId })).body.data.state).toBe("COMPLETED");
    expect(await stock(ITEM.barCart)).toBe(0);
  });
});

describe("bookings created at checkout", () => {
  it("an automatic DJ confirms a free slot and accepts the order; a clash waits for the professional", async () => {
    const [x, y] = [await newCustomer(), await newCustomer()];
    const slot = at(48);
    const [first] = await buy(x, [[ITEM.dj, 3]], { window: slot });
    expect(first!.state).toBe("ACCEPTED");
    const b1 = Booking.array().parse(
      (await api.call("GET", `/orders/${first!.id}/bookings`, { token: x.token })).body.data
    );
    expect(b1).toEqual([
      expect.objectContaining({
        state: "CONFIRMED",
        hours: 3,
        start: slot.start,
        end: new Date(Date.parse(slot.start) + 3 * HOUR).toISOString(),
      }),
    ]);
    const [second] = await buy(y, [[ITEM.dj, 1]], { window: slot });
    expect(second!.state).toBe("CREATED");
    const b2 = (await api.call("GET", `/orders/${second!.id}/bookings`, { token: y.token })).body.data;
    expect(b2[0].state).toBe("PENDING_ACCEPTANCE");
  });

  it("two checkouts booking the same providers at once both complete, one slot each", async () => {
    const [x, y] = [await newCustomer(), await newCustomer()];
    const slot = at(72);
    const sessions = await Promise.all(
      [x, y].map(async (c) =>
        startCheckout(
          c.token,
          await fill(c.token, [
            [ITEM.dj, 2],
            [ITEM.bartender, 2],
          ])
        )
      )
    );
    const results = await Promise.all(
      [x, y].map((c, i) => confirm(c.token, sessions[i]!.id, { addressId: c.addressId, window: slot }))
    );
    expect(results.map((r) => r.body.data?.state)).toEqual(["COMPLETED", "COMPLETED"]);
    const dj = await db.query<{ state: string }>(
      "SELECT state FROM bookings WHERE item_id = $1 AND starts_at = $2 ORDER BY state",
      [ITEM.dj, slot.start]
    );
    expect(dj.rows.map((r) => r.state)).toEqual(["CONFIRMED", "PENDING_ACCEPTANCE"]);
  });

  it("a bartender who confirms by hand gets a pending booking", async () => {
    const c = await newCustomer();
    const [o] = await buy(c, [[ITEM.bartender, 4]]);
    expect(o!.state).toBe("CREATED");
    const b = (await api.call("GET", `/orders/${o!.id}/bookings`, { token: c.token })).body.data;
    expect(b).toMatchObject([{ state: "PENDING_ACCEPTANCE", hours: 4, providerId: o!.providerId }]);
  });
});

describe("orders: cancellation and refunds", () => {
  const decide = (token: string, orderId: string, approve: boolean, ifMatch?: number) =>
    api.call("POST", `/partner/orders/${orderId}/cancellation`, {
      token,
      body: { approve },
      ...(ifMatch !== undefined ? { headers: { "if-match": String(ifMatch) } } : {}),
    });

  it("the store approves: stock returns, the card is refunded, and the customer sees the refund", async () => {
    const c = await newCustomer();
    const before = await stock(ITEM.cava);
    const [o] = await buy(c, [[ITEM.cava, 2]]);
    const asked = await api.call("POST", `/orders/${o!.id}/cancel-requests`, { token: c.token });
    expect(asked.body.data.state).toBe("CANCEL_REQUESTED");
    expect((await decide(await api.signIn(ACTOR.partnerGaslamp), o!.id, true)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    const harbor = await api.signIn(ACTOR.partnerHarbor);
    expect((await decide(harbor, o!.id, true, 1)).body.error?.code).toBe("VERSION_CONFLICT");
    const r = await decide(harbor, o!.id, true, asked.body.data.version);
    expect(r.body.data.state).toBe("CANCELLED");
    expect(await stock(ITEM.cava)).toBe(before);
    const w = Wallet.parse((await api.call("GET", "/wallet", { token: c.token })).body.data);
    expect(w.balance.minorUnits).toBe(0);
    expect(w.entries).toMatchObject([
      { kind: "REFUND", amount: { minorUnits: 5600 }, source: { type: "ORDER", id: o!.id } },
    ]);
    expect(await ledgerSums()).toEqual([]);
    // Nothing is pending any more.
    expect((await decide(harbor, o!.id, false)).body.error?.code).toBe("INVALID_TRANSITION");
  });

  it("money paid from the wallet goes back to it as credit", async () => {
    const c = await newCustomer();
    await db.tx((tx) =>
      post(tx, {
        userId: c.id,
        kind: "CREDIT",
        amount: { currency: "USD", minorUnits: 10_000 },
        source: { type: "TICKET", id: randomUUID() },
        reasonKey: "wallet.reason.goodwill",
        from: "platform:goodwill",
        to: `wallet:${c.id}`,
      })
    );
    const [o] = await buy(c, [[ITEM.tonic, 2]], { paymentMethod: "SIM_WALLET" });
    expect((await api.call("GET", "/wallet", { token: c.token })).body.data.balance.minorUnits).toBe(
      10_000 - 3700
    );
    await api.call("POST", `/orders/${o!.id}/cancel-requests`, { token: c.token });
    await decide(await api.signIn(ACTOR.partnerGaslamp), o!.id, true);
    const w = Wallet.parse((await api.call("GET", "/wallet", { token: c.token })).body.data);
    expect(w.balance.minorUnits).toBe(10_000);
    expect(w.entries.map((e) => e.kind)).toEqual(["CREDIT", "DEBIT", "CREDIT"]);
  });

  it("keeping the order moves it to preparation; a pending booking must be answered first", async () => {
    const c = await newCustomer();
    const [store] = await buy(c, [[ITEM.ice, 1]]);
    await api.call("POST", `/orders/${store!.id}/cancel-requests`, { token: c.token });
    const kept = await decide(await api.signIn(ACTOR.partnerGaslamp), store!.id, false);
    expect(kept.body.data.history.map((h: { state: string }) => h.state)).toEqual([
      "CREATED",
      "CANCEL_REQUESTED",
      "CANCEL_DENIED",
      "PREPARING",
    ]);

    const [service] = await buy(c, [[ITEM.bartender, 2]]);
    await api.call("POST", `/orders/${service!.id}/cancel-requests`, { token: c.token });
    // A store has no say over a professional's booking.
    expect((await decide(await api.signIn(ACTOR.partnerHarbor), service!.id, true)).status).toBe(403);
    const pro = await api.signIn(ACTOR.bartender1);
    expect((await decide(pro, service!.id, false)).body.error?.code).toBe("INVALID_TRANSITION");
    expect((await decide(pro, service!.id, true)).body.data.state).toBe("CANCELLED");
    const b = (await api.call("GET", `/orders/${service!.id}/bookings`, { token: c.token })).body.data;
    expect(b).toMatchObject([{ state: "DECLINED", declineReason: "Cancelled by the customer" }]);
  });

  it("an order that is already cancelled can't be asked again", async () => {
    const c = await newCustomer();
    const [o] = await buy(c, [[ITEM.ice, 1]]);
    await api.call("POST", `/orders/${o!.id}/cancel-requests`, { token: c.token });
    expect(
      (await api.call("POST", `/orders/${o!.id}/cancel-requests`, { token: c.token })).body.error?.code
    ).toBe("INVALID_TRANSITION");
  });
});

describe("scope", () => {
  it("a customer never sees another customer's orders or checkouts", async () => {
    const [x, y] = [await newCustomer(), await newCustomer()];
    const [o] = await buy(x, [[ITEM.ice, 1]]);
    for (const path of [
      `/orders/${o!.id}`,
      `/orders/${o!.id}/bookings`,
      `/checkout/sessions/${o!.checkoutId}`,
    ])
      expect((await api.call("GET", path, { token: y.token })).status, path).toBe(404);
    expect((await api.call("POST", `/orders/${o!.id}/cancel-requests`, { token: y.token })).status).toBe(404);
    expect((await api.call("GET", "/orders", { token: y.token })).body.data).toEqual([]);
  });

  it("staff can't shop, guests must sign in, and providers see only their own orders", async () => {
    const harbor = await api.signIn(ACTOR.partnerHarbor);
    for (const [method, path] of [
      ["GET", "/cart"],
      ["GET", "/orders"],
      ["GET", "/wallet"],
      ["GET", "/addresses"],
    ] as const) {
      expect((await api.call(method, path, { token: harbor })).body.error?.code, path).toBe(
        "FORBIDDEN_SCOPE"
      );
      expect((await api.call(method, path)).body.error?.code, path).toBe("AUTH_REQUIRED");
    }
    const mine = Order.array().parse((await api.call("GET", "/partner/orders", { token: harbor })).body.data);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((o) => o.providerId === "a1f2c3d4-0000-4000-8000-000000000001")).toBe(true);
    expect(
      (await api.call("GET", "/partner/orders", { token: await api.signIn(ACTOR.customerA) })).status
    ).toBe(403);
  });

  it("every confirmed checkout is audited", async () => {
    const rows = await db.query(
      "SELECT outcome, count(*)::int AS n FROM audit_log WHERE command = 'checkout.confirm' GROUP BY outcome"
    );
    const by = Object.fromEntries(rows.rows.map((r) => [r.outcome, r.n]));
    expect(by.OK).toBeGreaterThan(0);
    expect(by.REFUSED).toBeGreaterThan(0);
  });
});
