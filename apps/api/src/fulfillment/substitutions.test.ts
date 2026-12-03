import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { Order, OrderTracking, Substitution, Wallet } from "@bp/contracts";
import { ORDERS_ACCOUNT, post as ledgerPost, walletAccount } from "../commerce/ledger";
import { client, demoDatabase, startApi } from "../testing";
import { expireDueSubstitutions } from "./substitutions.repo";

const db = await demoDatabase();
const api = client((await startApi(db)).base);
const ASAP = { kind: "ASAP", timeZone: "America/Los_Angeles" } as const;

const tokens = new Map<string, string>();
const as = async (actorId: string) => {
  if (!tokens.has(actorId)) tokens.set(actorId, await api.signIn(actorId));
  return tokens.get(actorId)!;
};
const post = async (actorId: string, path: string, body: unknown = {}, version?: number) =>
  api.call("POST", path, {
    token: await as(actorId),
    body,
    ...(version !== undefined ? { headers: { "if-match": String(version) } } : {}),
  });

/** A new customer (with `credit` in their demo wallet) buys the lines; returns their id, token and orders. */
async function buy(lines: [string, number][], opts: { wallet?: boolean; credit?: number } = {}) {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test customer')", [id]);
  await db.query(
    "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, NULL, 'CUSTOMER')",
    [randomUUID(), id]
  );
  if (opts.credit)
    await db.tx((c) =>
      ledgerPost(c, {
        userId: id,
        kind: "CREDIT",
        amount: { currency: "USD", minorUnits: opts.credit! },
        source: { type: "TICKET", id: randomUUID() },
        reasonKey: "wallet.reason.goodwill",
        from: ORDERS_ACCOUNT,
        to: walletAccount(id),
      })
    );
  const token = await api.signIn(id);
  const address = (
    await api.call("POST", "/addresses", {
      token,
      body: { label: "Home", line1: "1 Test Way", city: "San Diego", postalCode: "92101" },
    })
  ).body.data.id;
  let cart;
  for (const [itemId, quantity] of lines)
    cart = (await api.call("POST", "/cart/lines", { token, body: { itemId, quantity } })).body.data;
  const cs = await api.call("POST", "/checkout/sessions", {
    token,
    headers: { "idempotency-key": `k-${randomUUID()}` },
    body: { cartId: cart.id, selectedLineIds: cart.lines.map((l: { id: string }) => l.id), mode: "COMBINED" },
  });
  const done = await api.call("POST", `/checkout/sessions/${cs.body.data.id}/confirm`, {
    token,
    headers: { "idempotency-key": `k-${randomUUID()}` },
    body: { addressId: address, window: ASAP, paymentMethod: opts.wallet ? "SIM_WALLET" : "SIM_CARD_OK" },
  });
  expect(done.body.data?.state, JSON.stringify(done.body)).toBe("COMPLETED");
  const orders = await Promise.all(
    (done.body.data.orderIds as string[]).map(async (o) =>
      Order.parse((await api.call("GET", `/orders/${o}`, { token })).body.data)
    )
  );
  return { id, token, orders };
}

const stock = async (itemId: string) =>
  (
    await db.query<{ available: number }>("SELECT available FROM inventory_levels WHERE item_id = $1", [
      itemId,
    ])
  ).rows[0]!.available;
const setStock = (itemId: string, n: number) =>
  db.query("UPDATE inventory_levels SET available = $2 WHERE item_id = $1", [itemId, n]);
/** Every test starts from the seed's stock, since a shortage empties a shelf for good. */
const restock = async () => {
  await setStock(ITEM.sparkling, 40);
  await setStock(ITEM.cava, 24);
  await setStock(ITEM.tequila, 6);
};
beforeEach(restock);
const order = async (token: string, id: string) =>
  Order.parse((await api.call("GET", `/orders/${id}`, { token })).body.data);
const wallet = async (token: string) => Wallet.parse((await api.call("GET", "/wallet", { token })).body.data);
const decide = (token: string, id: string, approve: boolean, version?: number) =>
  api.call("POST", `/substitutions/${id}/decision`, {
    token,
    body: { approve },
    ...(version !== undefined ? { headers: { "if-match": String(version) } } : {}),
  });
const short = async (orderId: string, itemId: string, reason = "Shelf is empty", version?: number) =>
  post(ACTOR.partnerHarbor, `/partner/orders/${orderId}/shortages`, { itemId, reason }, version);

describe("a store reports a short item", () => {
  it("proposes the curated alternative, empties the shelf and holds the order until the customer answers", async () => {
    const { token, orders } = await buy([[ITEM.sparkling, 2]]);
    const o = orders[0]!;
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`);

    // Refusals first: another store, a stale order, an item not on the order, a service, no reason.
    expect(
      (
        await post(ACTOR.partnerGaslamp, `/partner/orders/${o.id}/shortages`, {
          itemId: ITEM.sparkling,
          reason: "x",
        })
      ).body.error?.code
    ).toBe("FORBIDDEN_SCOPE");
    expect((await short(o.id, ITEM.sparkling, "x", 1)).body.error?.code).toBe("VERSION_CONFLICT");
    expect((await short(o.id, ITEM.cava)).body.error?.code).toBe("RESOURCE_NOT_FOUND");
    expect((await short(o.id, ITEM.sparkling, "   ")).body.error?.code).toBe("VALIDATION_FAILED");
    expect(
      (
        await post(ACTOR.customerA, `/partner/orders/${o.id}/shortages`, {
          itemId: ITEM.sparkling,
          reason: "x",
        })
      ).body.error?.code
    ).toBe("FORBIDDEN_SCOPE");

    const r = await short(o.id, ITEM.sparkling, "Bottle broke in the cooler");
    expect(r.status).toBe(201);
    const x = Substitution.parse(r.body.data);
    expect(x).toMatchObject({
      orderId: o.id,
      originalItemId: ITEM.sparkling,
      quantity: 2,
      proposedItemId: ITEM.cava, // first curated alternative with enough stock
      proposedUnitPrice: { minorUnits: 2800 },
      state: "AWAITING_APPROVAL",
      version: 3,
      rationale: ["sub.why.similar", "sub.why.sameProvider", "sub.why.inStock", "sub.why.notPricier"],
    });
    expect(Date.parse(x.expiresAt) - Date.parse(x.createdAt)).toBe(30 * 60_000);
    expect(await stock(ITEM.sparkling)).toBe(0);

    // One proposal at a time, and the order can't move on while it waits.
    expect((await short(o.id, ITEM.sparkling)).body.error?.code).toBe("VALIDATION_FAILED");
    const blocked = await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/preparing`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({
      code: "SUBSTITUTION_APPROVAL_REQUIRED",
      details: { substitutionId: x.id },
    });

    // Both sides see it; nobody else's customer does.
    const mine = Substitution.array().parse((await api.call("GET", "/substitutions", { token })).body.data);
    expect(mine.map((s) => s.id)).toEqual([x.id]);
    const stranger = (await buy([[ITEM.cava, 1]])).token;
    expect((await api.call("GET", "/substitutions", { token: stranger })).body.data).toEqual([]);
    expect((await decide(stranger, x.id, true)).body.error?.code).toBe("RESOURCE_NOT_FOUND");
    const store = (await api.call("GET", "/partner/substitutions", { token: await as(ACTOR.partnerHarbor) }))
      .body.data;
    expect(store.map((s: Substitution) => s.id)).toContain(x.id);
    const other = (await api.call("GET", "/partner/substitutions", { token: await as(ACTOR.partnerGaslamp) }))
      .body.data;
    expect(other.map((s: Substitution) => s.id)).not.toContain(x.id);
    // Staff can't answer for the customer.
    expect((await decide(await as(ACTOR.partnerHarbor), x.id, true)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );

    // The customer approves: the line is swapped, the cheaper price refunded, the alternative's stock taken.
    expect((await decide(token, x.id, true, 2)).body.error?.code).toBe("VERSION_CONFLICT");
    const approved = await decide(token, x.id, true, x.version);
    expect(approved.body.data).toMatchObject({ state: "APPROVED", version: 4 });
    expect(approved.body.data.decidedAt).toBeDefined();
    const after = await order(token, o.id);
    expect(after.lines).toMatchObject([
      { itemId: ITEM.cava, title: "Brut Cava, 750 ml", quantity: 2, unitPrice: { minorUnits: 2800 } },
    ]);
    expect(after.total.minorUnits).toBe(5600);
    expect(after.version).toBe(o.version + 2); // accepted, then substituted
    expect(await stock(ITEM.cava)).toBe(24 - 1 - 2); // the stranger's bottle, then this swap
    expect((await wallet(token)).entries).toMatchObject([
      { kind: "REFUND", amount: { minorUnits: 2 * 400 }, reasonKey: "wallet.reason.substitution_cheaper" },
    ]);
    expect((await decide(token, x.id, false)).body.error?.code).toBe("INVALID_TRANSITION");

    // Now the order moves on.
    expect((await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/preparing`)).body.data.state).toBe(
      "PREPARING"
    );
  });

  it("removing the item refunds it; removing the only item cancels and refunds the order", async () => {
    const { token, orders } = await buy([
      [ITEM.sparkling, 1],
      [ITEM.tequila, 1],
    ]);
    const o = orders[0]!;
    const x = (await short(o.id, ITEM.tequila)).body.data as Substitution;
    expect(x).toMatchObject({ proposedItemId: null, rationale: ["sub.why.noneSimilar"] });
    // Nothing to approve: the customer can only remove it.
    expect((await decide(token, x.id, true)).body.error?.code).toBe("VALIDATION_FAILED");
    expect((await decide(token, x.id, false)).body.data.state).toBe("REJECTED");
    const left = await order(token, o.id);
    expect(left.lines.map((l) => l.itemId)).toEqual([ITEM.sparkling]);
    expect(left.total.minorUnits).toBe(3200);
    expect(left.state).toBe("CREATED");
    expect((await wallet(token)).entries).toMatchObject([
      { kind: "REFUND", amount: { minorUnits: 6899 }, reasonKey: "wallet.reason.item_removed" },
    ]);

    const last = (await short(o.id, ITEM.sparkling, "Gone", left.version)).body.data as Substitution;
    await decide(token, last.id, false);
    const gone = await order(token, o.id);
    expect(gone.state).toBe("CANCELLED");
    expect(gone.history.map((h) => h.state)).toEqual(["CREATED", "CANCEL_REQUESTED", "CANCELLED"]);
    expect((await wallet(token)).entries.map((e) => [e.kind, e.amount.minorUnits, e.reasonKey])).toEqual([
      ["REFUND", 3200, "wallet.reason.order_cancelled"],
      ["REFUND", 6899, "wallet.reason.item_removed"],
    ]);
    // The short shelves stay empty.
    expect(await stock(ITEM.sparkling)).toBe(0);
  });

  it("only new, accepted or preparing orders with stocked items can report a shortage", async () => {
    const { orders } = await buy([[ITEM.sparkling, 1]]);
    await post(ACTOR.partnerHarbor, `/partner/orders/${orders[0]!.id}/reject`, { reason: "Closed" });
    expect((await short(orders[0]!.id, ITEM.sparkling)).body.error?.code).toBe("INVALID_TRANSITION");
    const service = (await buy([[ITEM.bartender, 2]])).orders[0]!;
    expect(
      (
        await post(ACTOR.bartender1, `/partner/orders/${service.id}/shortages`, {
          itemId: ITEM.bartender,
          reason: "x",
        })
      ).body.error?.code
    ).toBe("FORBIDDEN_SCOPE"); // professionals don't run stock
  });
});

describe("approval revalidates the alternative", () => {
  it("a changed price, a hidden listing or too little stock refuses; nothing changes", async () => {
    const { token, orders } = await buy([[ITEM.sparkling, 3]]);
    const o = orders[0]!;
    const x = (await short(o.id, ITEM.sparkling)).body.data as Substitution;
    expect(x.proposedItemId).toBe(ITEM.cava);

    await db.query("UPDATE catalog_items SET price_minor = 2900 WHERE id = $1", [ITEM.cava]);
    expect((await decide(token, x.id, true)).body.error?.code).toBe("AVAILABILITY_CHANGED");
    await db.query("UPDATE catalog_items SET price_minor = 2800, active = false WHERE id = $1", [ITEM.cava]);
    expect((await decide(token, x.id, true)).body.error?.code).toBe("AVAILABILITY_CHANGED");
    await db.query("UPDATE catalog_items SET active = true WHERE id = $1", [ITEM.cava]);
    await setStock(ITEM.cava, 2);
    expect((await decide(token, x.id, true)).body.error?.code).toBe("AVAILABILITY_CHANGED");
    expect(await stock(ITEM.cava)).toBe(2);
    expect((await order(token, o.id)).lines[0]!.itemId).toBe(ITEM.sparkling);

    await setStock(ITEM.cava, 3);
    expect((await decide(token, x.id, true)).body.data.state).toBe("APPROVED");
    expect(await stock(ITEM.cava)).toBe(0);
  });

  it("two answers at once: one wins, the stock is taken once", async () => {
    const { token, orders } = await buy([[ITEM.sparkling, 2]]);
    const x = (await short(orders[0]!.id, ITEM.sparkling)).body.data as Substitution;
    const [a, b] = await Promise.all([decide(token, x.id, true), decide(token, x.id, true)]);
    const codes = [a, b].map((r) => r.body.data?.state ?? r.body.error?.code).sort();
    expect(codes).toEqual(["APPROVED", "INVALID_TRANSITION"]);
    expect(await stock(ITEM.cava)).toBe(22);
    expect((await order(token, orders[0]!.id)).lines).toMatchObject([{ itemId: ITEM.cava, quantity: 2 }]);
  });

  it("a pricier alternative on a wallet-paid order is paid from the wallet, or refused when it can't be", async () => {
    // Cava short; the first curated alternative is the sparkling wine, $4 more a bottle.
    const poor = await buy([[ITEM.cava, 2]], { wallet: true, credit: 5600 });
    const x = (await short(poor.orders[0]!.id, ITEM.cava)).body.data as Substitution;
    expect(x).toMatchObject({
      proposedItemId: ITEM.sparkling,
      rationale: expect.arrayContaining(["sub.why.pricier"]),
    });
    expect((await decide(poor.token, x.id, true)).body.error?.code).toBe("PAYMENT_SIMULATED_DECLINE");
    expect(await stock(ITEM.sparkling)).toBe(40);

    await restock();
    const rich = await buy([[ITEM.cava, 2]], { wallet: true, credit: 10_000 });
    const y = (await short(rich.orders[0]!.id, ITEM.cava)).body.data as Substitution;
    expect((await decide(rich.token, y.id, true)).body.data.state).toBe("APPROVED");
    const w = await wallet(rich.token);
    expect(w.balance.minorUnits).toBe(10_000 - 5600 - 800);
    expect(w.entries[0]).toMatchObject({
      kind: "DEBIT",
      amount: { minorUnits: 800 },
      reasonKey: "wallet.reason.substitution_pricier",
    });
    // A later full refund returns exactly what was paid.
    const o = await order(rich.token, rich.orders[0]!.id);
    expect(o.total.minorUnits).toBe(6400);
    await api.call("POST", `/orders/${o.id}/cancel-requests`, { token: rich.token });
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/cancellation`, { approve: true });
    expect((await wallet(rich.token)).balance.minorUnits).toBe(10_000);
  });
});

describe("the time limit", () => {
  const backdate = (id: string) =>
    db.query("UPDATE substitutions SET expires_at = created_at + interval '1 millisecond' WHERE id = $1", [
      id,
    ]);

  it("an unanswered proposal expires: the item comes off the order and is refunded, the order moves on", async () => {
    const { token, orders } = await buy([
      [ITEM.sparkling, 1],
      [ITEM.cava, 1],
    ]);
    const o = orders[0]!;
    const x = (await short(o.id, ITEM.cava)).body.data as Substitution;
    await backdate(x.id);
    // Answering too late gets the expired proposal back, not an error, and changes nothing more.
    const late = await decide(token, x.id, true);
    expect(late.body.data).toMatchObject({ id: x.id, state: "EXPIRED", version: 4 });
    expect((await order(token, o.id)).lines.map((l) => l.itemId)).toEqual([ITEM.sparkling]);
    expect((await wallet(token)).entries).toMatchObject([
      { reasonKey: "wallet.reason.item_removed", amount: { minorUnits: 2800 } },
    ]);
    expect((await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`)).body.data.state).toBe(
      "ACCEPTED"
    );
  });

  it("the store preparing, the lists and the sweeper all expire a proposal whose time is up", async () => {
    const a = await buy([
      [ITEM.sparkling, 1],
      [ITEM.tequila, 1],
    ]);
    const xa = (await short(a.orders[0]!.id, ITEM.tequila)).body.data as Substitution;
    await backdate(xa.id);
    await post(ACTOR.partnerHarbor, `/partner/orders/${a.orders[0]!.id}/accept`);
    expect(
      (await post(ACTOR.partnerHarbor, `/partner/orders/${a.orders[0]!.id}/preparing`)).body.data
    ).toMatchObject({
      state: "PREPARING",
      lines: [{ itemId: ITEM.sparkling }],
      total: { minorUnits: 3200 },
    });

    await restock();
    const b = await buy([
      [ITEM.sparkling, 1],
      [ITEM.tequila, 1],
    ]);
    const xb = (await short(b.orders[0]!.id, ITEM.tequila)).body.data as Substitution;
    await backdate(xb.id);
    const listed = Substitution.array().parse(
      (await api.call("GET", "/substitutions", { token: b.token })).body.data
    );
    expect(listed[0]).toMatchObject({ id: xb.id, state: "EXPIRED" });

    await restock();
    const c = await buy([
      [ITEM.sparkling, 1],
      [ITEM.tequila, 1],
    ]);
    const xc = (await short(c.orders[0]!.id, ITEM.tequila)).body.data as Substitution;
    await backdate(xc.id);
    expect(await expireDueSubstitutions(db)).toBe(1);
    expect(await expireDueSubstitutions(db)).toBe(0);
    expect((await order(c.token, c.orders[0]!.id)).lines.map((l) => l.itemId)).toEqual([ITEM.sparkling]);
  });

  it("reporting the same item again after its proposal ran out finds it already off the order", async () => {
    const { token, orders } = await buy([
      [ITEM.sparkling, 1],
      [ITEM.cava, 1],
    ]);
    const o = orders[0]!;
    const x = (await short(o.id, ITEM.cava)).body.data as Substitution;
    await backdate(x.id);
    // The sweeper hasn't run: the report expires the old proposal first, then sees the item is gone.
    // The refusal rolls the whole command back; the expiry happens once, when the sweeper runs.
    expect((await short(o.id, ITEM.cava)).body.error?.code).toBe("RESOURCE_NOT_FOUND");
    expect(await expireDueSubstitutions(db)).toBe(1);
    expect((await short(o.id, ITEM.cava)).body.error?.code).toBe("RESOURCE_NOT_FOUND");
    expect((await order(token, o.id)).lines.map((l) => l.itemId)).toEqual([ITEM.sparkling]);
    const refunds = (await wallet(token)).entries.filter((e) => e.reasonKey === "wallet.reason.item_removed");
    expect(refunds).toHaveLength(1);
    expect(
      Substitution.array().parse((await api.call("GET", "/substitutions", { token })).body.data)
    ).toMatchObject([{ id: x.id, state: "EXPIRED" }]);
  });

  it("an order that ends retires its proposal and leaves the short shelf empty", async () => {
    const { token, orders } = await buy([
      [ITEM.sparkling, 2],
      [ITEM.cava, 1],
    ]);
    const o = orders[0]!;
    const x = (await short(o.id, ITEM.sparkling)).body.data as Substitution;
    await api.call("POST", `/orders/${o.id}/cancel-requests`, { token });
    expect(
      (await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/cancellation`, { approve: true })).body.data
        .state
    ).toBe("CANCELLED");
    expect(await stock(ITEM.sparkling)).toBe(0);
    expect(await stock(ITEM.cava)).toBe(24);
    const mine = Substitution.array().parse((await api.call("GET", "/substitutions", { token })).body.data);
    expect(mine.find((s) => s.id === x.id)).toMatchObject({ state: "EXPIRED" });
    expect((await decide(token, x.id, true)).body.error?.code).toBe("INVALID_TRANSITION");

    await restock();
    const r = await buy([
      [ITEM.sparkling, 1],
      [ITEM.cava, 1],
    ]);
    await setStock(ITEM.sparkling, 10);
    const y = (await short(r.orders[0]!.id, ITEM.cava)).body.data as Substitution;
    const rej = await post(ACTOR.partnerHarbor, `/partner/orders/${r.orders[0]!.id}/reject`, {
      reason: "Closed",
    });
    expect(rej.body.data?.state, JSON.stringify(rej.body)).toBe("REJECTED");
    expect(await stock(ITEM.cava)).toBe(0);
    expect(await stock(ITEM.sparkling)).toBe(11);
    expect(
      Substitution.array().parse((await api.call("GET", "/substitutions", { token: r.token })).body.data)[0]
    ).toMatchObject({ id: y.id, state: "EXPIRED" });
  });
});

describe("order tracking", () => {
  it("shows the delivery's state, the driver's display name and progress, to the order's customer only", async () => {
    const { token, orders } = await buy([[ITEM.sparkling, 1]]);
    const o = orders[0]!;
    const track = async () =>
      OrderTracking.parse((await api.call("GET", `/orders/${o.id}/tracking`, { token })).body.data);
    expect(await track()).toMatchObject({
      orderId: o.id,
      deliveryState: null,
      driverName: null,
      progress: 0,
    });

    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`);
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/preparing`);
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/ready`);
    expect(await track()).toMatchObject({ deliveryState: "UNASSIGNED", driverName: null, progress: 0.05 });

    const d = (await api.call("GET", "/deliveries", { token: await as(ACTOR.dispatcher) })).body.data.find(
      (x: { orderId: string }) => x.orderId === o.id
    );
    await api.call("PUT", "/driver/availability", { token: await as(ACTOR.driverA), body: { online: true } });
    await post(ACTOR.dispatcher, `/deliveries/${d.id}/offers`, { driverId: ACTOR.driverA });
    await post(ACTOR.driverA, `/deliveries/${d.id}/offer/accept`);
    await post(ACTOR.driverA, `/deliveries/${d.id}/arrive-pickup`);
    const t = await track();
    expect(t).toMatchObject({ deliveryState: "AT_PICKUP", driverName: "Driver A", progress: 0.3 });
    // Nothing that identifies or locates the driver beyond the display name.
    expect(Object.keys(t).sort()).toEqual([
      "deliveryState",
      "driverName",
      "orderId",
      "progress",
      "updatedAt",
    ]);

    const stranger = (await buy([[ITEM.cava, 1]])).token;
    expect((await api.call("GET", `/orders/${o.id}/tracking`, { token: stranger })).body.error?.code).toBe(
      "RESOURCE_NOT_FOUND"
    );
    expect(
      (await api.call("GET", `/orders/${o.id}/tracking`, { token: await as(ACTOR.dispatcher) })).body.error
        ?.code
    ).toBe("FORBIDDEN_SCOPE");
  });
});
