import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { Booking, Delivery, InventoryPosition, Order, Wallet } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";
import { expireDueBookings } from "./fulfillment.repo";

const db = await demoDatabase();
const api = client((await startApi(db)).base);
const HOUR = 3_600_000;
const ASAP = { kind: "ASAP", timeZone: "America/Los_Angeles" } as const;
const at = (h: number) =>
  ({
    kind: "SCHEDULED",
    start: new Date(Date.now() + h * HOUR).toISOString(),
    timeZone: "America/Los_Angeles",
  }) as const;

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

/** A new customer buys the lines; returns their token and the orders created. */
async function buy(lines: [string, number][], window: unknown = ASAP) {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test customer')", [id]);
  await db.query(
    "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, NULL, 'CUSTOMER')",
    [randomUUID(), id]
  );
  const token = await api.signIn(id);
  const address = (
    await api.call("POST", "/addresses", {
      token,
      body: {
        label: "Home",
        line1: "1 Test Way",
        city: "San Diego",
        postalCode: "92101",
        deliveryNotes: "Gate 4",
      },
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
    body: { addressId: address, window, paymentMethod: "SIM_CARD_OK" },
  });
  expect(done.body.data?.state, JSON.stringify(done.body)).toBe("COMPLETED");
  const orders = await Promise.all(
    (done.body.data.orderIds as string[]).map(async (o) =>
      Order.parse((await api.call("GET", `/orders/${o}`, { token })).body.data)
    )
  );
  return { token, orders };
}

const stock = async (itemId: string) =>
  (
    await db.query<{ available: number }>("SELECT available FROM inventory_levels WHERE item_id = $1", [
      itemId,
    ])
  ).rows[0]!.available;
const refunds = async (token: string) =>
  Wallet.parse((await api.call("GET", "/wallet", { token })).body.data).entries.filter(
    (e) => e.kind === "REFUND"
  );

describe("store: accept, prepare, hand over", () => {
  it("a product order goes from new to ready and lands in the dispatch queue with only the drop-off", async () => {
    const { orders } = await buy([[ITEM.sparkling, 2]]);
    const o = orders[0]!;
    expect((await post(ACTOR.partnerGaslamp, `/partner/orders/${o.id}/accept`)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    expect((await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`, {}, 9)).body.error?.code).toBe(
      "VERSION_CONFLICT"
    );
    const accepted = await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`, {}, o.version);
    expect(accepted.body.data.state).toBe("ACCEPTED");
    expect((await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`)).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
    // Ready before preparing is not a step the order machine allows.
    expect((await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/ready`)).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/preparing`);
    const ready = await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/ready`);
    expect(ready.body.data.state).toBe("READY");

    const queue = Delivery.array().parse(
      (await api.call("GET", "/deliveries", { token: await as(ACTOR.dispatcher) })).body.data
    );
    const d = queue.find((x) => x.orderId === o.id)!;
    expect(d).toMatchObject({
      state: "UNASSIGNED",
      driverId: null,
      itemCount: 2,
      dropoff: { line1: "1 Test Way", city: "San Diego", postalCode: "92101", deliveryNotes: "Gate 4" },
    });
    // The job never carries who the customer is.
    expect(JSON.stringify(d)).not.toContain("Test customer");
  });

  it("rejecting needs a reason, releases the stock once and refunds the card", async () => {
    const before = await stock(ITEM.cava);
    const { token, orders } = await buy([[ITEM.cava, 3]]);
    const o = orders[0]!;
    expect(
      (await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/reject`, { reason: "  " })).body.error?.code
    ).toBe("VALIDATION_FAILED");
    const r = await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/reject`, {
      reason: "Closed for inventory",
    });
    expect(r.body.data.state).toBe("REJECTED");
    expect(await stock(ITEM.cava)).toBe(before);
    expect(
      (await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/reject`, { reason: "again" })).body.error
        ?.code
    ).toBe("INVALID_TRANSITION");
    expect(await stock(ITEM.cava)).toBe(before);
    expect(await refunds(token)).toMatchObject([
      { amount: { minorUnits: 3 * 2800 }, reasonKey: "wallet.reason.order_rejected" },
    ]);
  });

  it("a rental-free, product-free order is handed over at once", async () => {
    // A professional's service order has no delivery; finishing its booking fulfills it (below).
    const { orders } = await buy([[ITEM.bartender, 1]]);
    expect(orders[0]!.state).toBe("CREATED");
  });
});

describe("inventory counts", () => {
  it("a partner counts its own stock with the version it saw; checkout bumps the version too", async () => {
    const harbor = await as(ACTOR.partnerHarbor);
    const list = InventoryPosition.array().parse(
      (await api.call("GET", "/partner/inventory", { token: harbor })).body.data
    );
    expect(list.every((i) => i.providerId === "a1f2c3d4-0000-4000-8000-000000000001")).toBe(true);
    const ice = await api.call("GET", "/partner/inventory", { token: await as(ACTOR.partnerGaslamp) });
    const pos = (ice.body.data as InventoryPosition[]).find((i) => i.itemId === ITEM.ice)!;
    await buy([[ITEM.ice, 1]]);
    const stale = await api.call("PATCH", `/partner/inventory/${ITEM.ice}`, {
      token: await as(ACTOR.partnerGaslamp),
      headers: { "if-match": String(pos.version) },
      body: { onHand: 50 },
    });
    expect(stale.body.error?.code).toBe("VERSION_CONFLICT");
    const fresh = await api.call("PATCH", `/partner/inventory/${ITEM.ice}`, {
      token: await as(ACTOR.partnerGaslamp),
      headers: { "if-match": String(pos.version + 1) },
      body: { onHand: 50 },
    });
    expect(fresh.body.data).toMatchObject({ itemId: ITEM.ice, onHand: 50, version: pos.version + 2 });
    const other = await api.call("PATCH", `/partner/inventory/${ITEM.ice}`, {
      token: harbor,
      headers: { "if-match": String(pos.version + 2) },
      body: { onHand: 1 },
    });
    expect(other.body.error?.code).toBe("FORBIDDEN_SCOPE");
    const noVersion = await api.call("PATCH", `/partner/inventory/${ITEM.ice}`, {
      token: await as(ACTOR.partnerGaslamp),
      body: { onHand: 1 },
    });
    expect(noVersion.body.error?.details?.fields).toEqual(["If-Match"]);
    const bad = await api.call("PATCH", `/partner/inventory/${ITEM.ice}`, {
      token: await as(ACTOR.partnerGaslamp),
      headers: { "if-match": String(pos.version + 2) },
      body: { onHand: 10000 },
    });
    expect(bad.body.error?.code).toBe("VALIDATION_FAILED");
  });
});

describe("professional bookings", () => {
  const bookingsOf = async (token: string, orderId: string) =>
    Booking.array().parse((await api.call("GET", `/orders/${orderId}/bookings`, { token })).body.data);

  it("accept, check in, start and complete: the order follows its booking to fulfilled", async () => {
    const { token, orders } = await buy([[ITEM.bartender, 2]], at(200));
    const o = orders[0]!;
    const [b] = await bookingsOf(token, o.id);
    expect((await post(ACTOR.djCoastal, `/partner/bookings/${b!.id}/accept`)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    const accepted = await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/accept`, {}, b!.version);
    expect(accepted.body.data.state).toBe("CONFIRMED");
    expect((await api.call("GET", `/orders/${o.id}`, { token })).body.data.state).toBe("ACCEPTED");
    for (const s of ["check-in", "start"]) await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/${s}`);
    expect((await api.call("GET", `/orders/${o.id}`, { token })).body.data.state).toBe("FULFILLING");
    await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/complete`);
    const done = Order.parse((await api.call("GET", `/orders/${o.id}`, { token })).body.data);
    expect(done.history.map((h) => h.state)).toEqual([
      "CREATED",
      "ACCEPTED",
      "PREPARING",
      "READY",
      "FULFILLING",
      "FULFILLED",
    ]);
    expect((await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/teleport`)).status).toBe(404);
  });

  it("a booking nobody answered expires at its start time; the order is rejected and refunded", async () => {
    const waiting = await buy([[ITEM.bartender, 1]], at(260));
    const answered = await buy([[ITEM.bartender, 1]], at(270));
    const [w] = await bookingsOf(waiting.token, waiting.orders[0]!.id);
    const [a] = await bookingsOf(answered.token, answered.orders[0]!.id);
    await post(ACTOR.bartender1, `/partner/bookings/${a!.id}/accept`);
    // Not due yet: nothing happens.
    await expireDueBookings(db);
    expect((await bookingsOf(waiting.token, waiting.orders[0]!.id))[0]!.state).toBe("PENDING_ACCEPTANCE");
    await db.query(
      "UPDATE bookings SET starts_at = starts_at - interval '300 hours', ends_at = ends_at - interval '300 hours' WHERE id = ANY($1)",
      [[w!.id, a!.id]]
    );
    expect(await expireDueBookings(db)).toBeGreaterThanOrEqual(1);
    expect((await bookingsOf(waiting.token, waiting.orders[0]!.id))[0]!.state).toBe("EXPIRED");
    const order = Order.parse(
      (await api.call("GET", `/orders/${waiting.orders[0]!.id}`, { token: waiting.token })).body.data
    );
    expect(order.state).toBe("REJECTED");
    expect(await refunds(waiting.token)).toHaveLength(1);
    // A confirmed booking is the professional's to run, whatever the clock says.
    expect((await bookingsOf(answered.token, answered.orders[0]!.id))[0]!.state).toBe("CONFIRMED");
    const journal = await db.query(
      "SELECT actor_id, command FROM audit_log WHERE command = 'booking.expire' ORDER BY sequence DESC LIMIT 1"
    );
    expect(journal.rows[0]).toEqual({ actor_id: "system", command: "booking.expire" });
  });

  it("declining the only booking rejects the order and refunds it", async () => {
    const { token, orders } = await buy([[ITEM.bartender, 1]], at(220));
    const [b] = await bookingsOf(token, orders[0]!.id);
    expect((await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/decline`, { reason: "" })).status).toBe(
      422
    );
    const r = await post(ACTOR.bartender1, `/partner/bookings/${b!.id}/decline`, {
      reason: "Already booked",
    });
    expect(r.body.data).toMatchObject({ state: "DECLINED", declineReason: "Already booked" });
    expect((await api.call("GET", `/orders/${orders[0]!.id}`, { token })).body.data.state).toBe("REJECTED");
    expect(await refunds(token)).toHaveLength(1);
  });

  it("a professional can't confirm two bookings over the same hours", async () => {
    const slot = at(240);
    const x = await buy([[ITEM.bartender, 3]], slot);
    const y = await buy([[ITEM.bartender, 3]], slot);
    const [bx] = await bookingsOf(x.token, x.orders[0]!.id);
    const [by] = await bookingsOf(y.token, y.orders[0]!.id);
    expect((await post(ACTOR.bartender1, `/partner/bookings/${bx!.id}/accept`)).body.data.state).toBe(
      "CONFIRMED"
    );
    const clash = await post(ACTOR.bartender1, `/partner/bookings/${by!.id}/accept`);
    expect(clash.body.error).toMatchObject({
      code: "BOOKING_CONFLICT",
      details: { conflictingBookingId: bx!.id },
    });
  });

  it("a booking whose customer asked to cancel can't be checked in", async () => {
    const { token, orders } = await buy([[ITEM.dj, 1]], at(260));
    const [b] = await bookingsOf(token, orders[0]!.id);
    expect(b!.state).toBe("CONFIRMED");
    await api.call("POST", `/orders/${orders[0]!.id}/cancel-requests`, { token });
    expect((await post(ACTOR.djCoastal, `/partner/bookings/${b!.id}/check-in`)).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
  });
});

describe("dispatch and driver", () => {
  /** A ready order's delivery, waiting for a driver. */
  async function readyDelivery(lines: [string, number][]) {
    const bought = await buy(lines);
    const o = bought.orders[0]!;
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/accept`);
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/preparing`);
    await post(ACTOR.partnerHarbor, `/partner/orders/${o.id}/ready`);
    const all = (await api.call("GET", "/deliveries", { token: await as(ACTOR.dispatcher) })).body
      .data as Delivery[];
    return { ...bought, order: o, delivery: all.find((d) => d.orderId === o.id)! };
  }
  const online = async (driver: string, value: boolean) =>
    api.call("PUT", "/driver/availability", { token: await as(driver), body: { online: value } });

  it("offer, accept, pick up, deliver with the simulated recipient check: the order is fulfilled", async () => {
    const { token, order, delivery } = await readyDelivery([[ITEM.sparkling, 1]]);
    const offer = (driver: string) =>
      post(ACTOR.dispatcher, `/deliveries/${delivery.id}/offers`, { driverId: driver });
    await online(ACTOR.driverA, false);
    expect((await offer(ACTOR.driverA)).body.error?.code).toBe("VALIDATION_FAILED"); // offline
    expect((await online(ACTOR.driverA, true)).body.data).toMatchObject({
      online: true,
      activeDeliveryId: null,
    });
    expect((await offer(ACTOR.customerA)).body.error?.code).toBe("VALIDATION_FAILED");
    const offered = await offer(ACTOR.driverA);
    expect(offered.body.data.assignments).toMatchObject([
      { driverId: ACTOR.driverA, status: "OFFERED", revision: 1 },
    ]);
    // Only the driver it was offered to sees it, and only they can take it.
    expect(
      (
        (await api.call("GET", "/deliveries", { token: await as(ACTOR.driverB) })).body.data as Delivery[]
      ).some((d) => d.id === delivery.id)
    ).toBe(false);
    expect((await post(ACTOR.driverB, `/deliveries/${delivery.id}/offer/accept`)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    const taken = await post(ACTOR.driverA, `/deliveries/${delivery.id}/offer/accept`);
    expect(taken.body.data).toMatchObject({ state: "ASSIGNED", driverId: ACTOR.driverA });
    expect(
      (await api.call("GET", "/driver/status", { token: await as(ACTOR.driverA) })).body.data.activeDeliveryId
    ).toBe(delivery.id);
    // Steps out of order are refused by the delivery machine; another driver can't work it.
    expect((await post(ACTOR.driverA, `/deliveries/${delivery.id}/depart`)).body.error?.code).toBe(
      "INVALID_TRANSITION"
    );
    expect((await post(ACTOR.driverB, `/deliveries/${delivery.id}/arrive-pickup`)).body.error?.code).toBe(
      "FORBIDDEN_SCOPE"
    );
    await post(ACTOR.driverA, `/deliveries/${delivery.id}/arrive-pickup`);
    expect((await post(ACTOR.driverA, `/deliveries/${delivery.id}/pickup`, { note: " " })).status).toBe(422);
    await post(ACTOR.driverA, `/deliveries/${delivery.id}/pickup`, { note: "1 bottle, sealed" });
    expect((await api.call("GET", `/orders/${order.id}`, { token })).body.data.state).toBe("FULFILLING");
    await post(ACTOR.driverA, `/deliveries/${delivery.id}/depart`);
    await post(ACTOR.driverA, `/deliveries/${delivery.id}/arrive-dropoff`);
    const done = await post(ACTOR.driverA, `/deliveries/${delivery.id}/complete`, {
      verification: "SIM_PASSED",
      note: "Handed to recipient",
    });
    expect(done.body.data.state).toBe("DELIVERED");
    expect(done.body.data.evidence.map((e: { kind: string }) => e.kind)).toEqual(["PICKUP", "DROPOFF"]);
    expect((await api.call("GET", `/orders/${order.id}`, { token })).body.data.state).toBe("FULFILLED");
    await online(ACTOR.driverA, false);
  });

  it("a failed recipient check means a return: stock goes back and the order is refunded", async () => {
    const before = await stock(ITEM.tequila);
    const { token, order, delivery } = await readyDelivery([[ITEM.tequila, 1]]);
    await online(ACTOR.driverB, true);
    await post(ACTOR.dispatcher, `/deliveries/${delivery.id}/offers`, { driverId: ACTOR.driverB });
    await post(ACTOR.driverB, `/deliveries/${delivery.id}/offer/accept`);
    for (const s of ["arrive-pickup"]) await post(ACTOR.driverB, `/deliveries/${delivery.id}/${s}`);
    await post(ACTOR.driverB, `/deliveries/${delivery.id}/pickup`, { note: "ok" });
    await post(ACTOR.driverB, `/deliveries/${delivery.id}/depart`);
    await post(ACTOR.driverB, `/deliveries/${delivery.id}/arrive-dropoff`);
    const skipped = await post(ACTOR.driverB, `/deliveries/${delivery.id}/complete`, {
      verification: "NOT_REQUIRED",
      note: "Left at the door",
    });
    expect(skipped.body.error?.code).toBe("VALIDATION_FAILED");
    const failed = await post(ACTOR.driverB, `/deliveries/${delivery.id}/complete`, {
      verification: "SIM_FAILED",
      note: "No adult present",
    });
    expect(failed.body.data).toMatchObject({
      state: "DELIVERY_FAILED",
      failureReason: "Recipient check failed (simulated)",
    });
    await post(ACTOR.driverB, `/deliveries/${delivery.id}/return`);
    expect((await post(ACTOR.driverB, `/deliveries/${delivery.id}/returned`)).body.data.state).toBe(
      "RETURNED"
    );
    expect(await stock(ITEM.tequila)).toBe(before);
    expect((await api.call("GET", `/orders/${order.id}`, { token })).body.data.state).toBe(
      "FULFILLMENT_FAILED"
    );
    expect(await refunds(token)).toMatchObject([{ reasonKey: "wallet.reason.order_fulfillment_failed" }]);
    await online(ACTOR.driverB, false);
  });

  it("reassigning revokes the earlier driver and keeps the history", async () => {
    const { delivery } = await readyDelivery([[ITEM.cava, 1]]);
    await online(ACTOR.driverA, true);
    await online(ACTOR.driverB, true);
    await post(ACTOR.dispatcher, `/deliveries/${delivery.id}/offers`, { driverId: ACTOR.driverA });
    await post(ACTOR.driverA, `/deliveries/${delivery.id}/offer/accept`);
    const moved = await post(ACTOR.dispatcher, `/deliveries/${delivery.id}/offers`, {
      driverId: ACTOR.driverB,
    });
    expect(moved.body.data.state).toBe("UNASSIGNED");
    expect(moved.body.data.assignments.map((a: { status: string }) => a.status)).toEqual([
      "REVOKED",
      "OFFERED",
    ]);
    expect(
      (await post(ACTOR.driverB, `/deliveries/${delivery.id}/offer/decline`)).body.data.assignments[1].status
    ).toBe("DECLINED");
    expect(
      (await post(ACTOR.dispatcher, `/deliveries/${delivery.id}/offers`, { driverId: ACTOR.driverA })).body
        .data.assignments
    ).toHaveLength(3);
    const drivers = (await api.call("GET", "/dispatch/drivers", { token: await as(ACTOR.dispatcher) })).body
      .data;
    expect(drivers.map((d: { actor: { id: string } }) => d.actor.id)).toEqual([ACTOR.driverA, ACTOR.driverB]);
    expect((await api.call("GET", "/dispatch/drivers", { token: await as(ACTOR.driverA) })).status).toBe(403);
    await online(ACTOR.driverA, false);
    await online(ACTOR.driverB, false);
  });
});
