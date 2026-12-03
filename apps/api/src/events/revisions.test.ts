import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { Cart, EventDetails, EventDraft, EventRecord, EventRevision, Order, Wallet } from "@bp/contracts";
import { post, walletAccount } from "../commerce/ledger";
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
const decide = (id: string, approve: boolean, note = "") =>
  ops(ACTOR.orgAdmin, "POST", `/partner/event-revisions/${id}/decision`, { approve, note });

/** A new customer with one address, and a caller bound to their token. */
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
  return { id, address, call };
}
type Customer = Awaited<ReturnType<typeof customer>>;

/** Demo credit put in a customer's wallet, as a support credit would. */
const credit = (userId: string, minor: number) =>
  db.tx((c) =>
    post(c, {
      userId,
      kind: "CREDIT",
      amount: { currency: "USD", minorUnits: minor },
      source: { type: "TICKET", id: randomUUID() },
      reasonKey: "wallet.reason.support_credit",
      from: "support",
      to: walletAccount(userId),
    })
  );

/** Buys a whole Rooftop Night (30 guests, 4 hours, DJ) next week, by card or from the wallet. */
async function rooftopEvent(paymentMethod: "SIM_CARD_OK" | "SIM_WALLET" = "SIM_CARD_OK", walletExtra = 0) {
  const who = await customer();
  const start = new Date(Date.now() + 7 * 86_400_000);
  start.setUTCHours(20, 0, 0, 0);
  const d0 = EventDraft.parse(
    (await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data
  );
  const d = EventDraft.parse(
    (await who.call("PUT", `/event-drafts/${d0.id}`, { ...d0, dateTime: start.toISOString() })).body.data
  );
  const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
  if (paymentMethod === "SIM_WALLET")
    await credit(
      who.id,
      cart.lines.reduce((n, l) => n + l.priceSnapshot.minorUnits * l.quantity, 0) + walletExtra
    );
  const cs = await who.call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await who.call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    { addressId: who.address, window: ASAP, paymentMethod },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  expect(done.body.data?.state, JSON.stringify(done.body)).toBe("COMPLETED");
  const [event] = EventRecord.array().parse((await who.call("GET", "/events")).body.data);
  return { who, event: event! };
}

const propose = (who: Customer, e: EventRecord, details: EventDetails, note = "", baseVersion = e.version) =>
  who.call("POST", `/events/${e.id}/revisions`, { baseVersion, details, note });
const more = (d: EventDetails, id: string, by: number): EventDetails => ({
  ...d,
  items: d.items.some((i) => i.referenceId === id)
    ? d.items.map((i) => (i.referenceId === id ? { ...i, quantity: i.quantity + by } : i))
    : [...d.items, { kind: "PRODUCT", referenceId: id, quantity: by }],
});
const wallet = async (who: Customer) => Wallet.parse((await who.call("GET", "/wallet")).body.data);
const event = async (who: Customer, id: string) =>
  EventRecord.parse((await who.call("GET", `/events/${id}`)).body.data);
const ledgerRows = async () =>
  (await db.query("SELECT count(*)::int AS n FROM ledger_transactions")).rows[0]!.n;

// Plenty on the shelf, so the tests don't run each other out of stock.
beforeEach(async () => {
  await db.query("UPDATE inventory_levels SET available = 500 WHERE available IS NOT NULL");
});

describe("proposing a change", () => {
  it("opens a revision in review with its impact; only the organizer sees and withdraws it", async () => {
    const { who, event: e } = await rooftopEvent();
    const res = await propose(who, e, { ...e.details, guestCount: 40 }, "  ten more friends  ");
    expect(res.status).toBe(200);
    const r = EventRevision.parse(res.body.data);
    expect(r).toMatchObject({ state: "REVIEWING", baseVersion: 1, note: "ten more friends" });
    expect(r.impact).toMatchObject({ guestDelta: 10, venueChanged: false, timeChanged: false });

    const other = await customer();
    expect((await other.call("GET", `/events/${e.id}/revisions`)).status).toBe(404);
    expect((await other.call("POST", `/event-revisions/${r.id}/withdraw`)).status).toBe(404);
    expect((await propose(other, e, { ...e.details, guestCount: 41 })).status).toBe(404);
    // Staff profiles plan no events of their own.
    expect((await ops(ACTOR.orgAdmin, "GET", `/events/${e.id}/revisions`)).status).toBe(403);

    expect((await who.call("POST", `/event-revisions/${r.id}/withdraw`)).body.data.state).toBe("WITHDRAWN");
    expect((await who.call("POST", `/event-revisions/${r.id}/withdraw`)).status).toBe(409);
    const list = EventRevision.array().parse((await who.call("GET", `/events/${e.id}/revisions`)).body.data);
    expect(list.map((x) => x.state)).toEqual(["WITHDRAWN"]);
  });

  it("refuses bad bodies and bad details with the field's path", async () => {
    const { who, event: e } = await rooftopEvent();
    const bad = await who.call("POST", `/events/${e.id}/revisions`, {
      baseVersion: 0,
      details: e.details,
      note: "",
    });
    expect(bad.status).toBe(422);
    const notObject = await who.call("POST", `/events/${e.id}/revisions`, {
      baseVersion: 1,
      details: "x",
      note: "",
    });
    expect(notObject.status).toBe(422);
    const field = await propose(who, e, { ...e.details, guestCount: 0 });
    expect(field.body.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: ["guestCount"] },
    });
    expect(
      (await who.call("POST", `/events/${e.id}/revisions`, { baseVersion: 1, details: e.details })).status
    ).toBe(422);
  });

  it("keeps the organizer's note out of the journal and the audit log", async () => {
    const { who, event: e } = await rooftopEvent();
    const r = (await propose(who, e, { ...e.details, guestCount: 35 }, "my private reason")).body.data;
    await decide(r.id, false, "the team's private answer");
    const outbox = await db.query("SELECT payload::text AS p FROM outbox WHERE aggregate_id = $1", [r.id]);
    expect(outbox.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(outbox.rows)).not.toMatch(/private/);
    const topics = (
      await db.query("SELECT topic FROM outbox WHERE aggregate_id = $1 ORDER BY sequence", [r.id])
    ).rows.map((x) => x.topic);
    expect(topics).toEqual([
      "event.revision.proposed",
      "event.revision.reviewing",
      "event.revision.rejected",
    ]);
  });
});

describe("approving a change", () => {
  it("a drink increase the store can't supply is refused and nothing changes", async () => {
    const { who, event: e } = await rooftopEvent();
    await db.query("UPDATE inventory_levels SET available = 6 WHERE item_id = $1", [ITEM.tequila]);
    const r = (await propose(who, e, more(e.details, ITEM.tequila, 7))).body.data;
    const before = await ledgerRows();
    const res = await decide(r.id, true);
    expect(res.body.error?.code).toBe("AVAILABILITY_CHANGED");
    expect((await event(who, e.id)).version).toBe(1);
    expect(await ledgerRows()).toBe(before);
    const [still] = EventRevision.array().parse(
      (await who.call("GET", `/events/${e.id}/revisions`)).body.data
    );
    expect(still!.state).toBe("REVIEWING");
  });

  it("a wallet-paid event pays its additions from the wallet, and a short wallet refuses the change", async () => {
    const { who, event: e } = await rooftopEvent("SIM_WALLET");
    expect((await wallet(who)).balance.minorUnits).toBe(0);
    const r = (await propose(who, e, more(e.details, ITEM.sparkling, 2))).body.data;
    const before = await ledgerRows();
    expect((await decide(r.id, true)).body.error?.code).toBe("PAYMENT_SIMULATED_DECLINE");
    expect(await ledgerRows()).toBe(before);
    expect((await event(who, e.id)).orderIds).toEqual(e.orderIds);

    await credit(who.id, 6400);
    expect((await decide(r.id, true)).body.data.state).toBe("APPLIED");
    const after = await event(who, e.id);
    expect(after).toMatchObject({ version: 2 });
    expect(after.orderIds).toHaveLength(e.orderIds.length + 1);
    const w = await wallet(who);
    expect(w.balance.minorUnits).toBe(0);
    expect(w.entries[0]).toMatchObject({ kind: "DEBIT", reasonKey: "wallet.reason.event_change_charge" });
    const extra = after.orderIds.find((x) => !e.orderIds.includes(x))!;
    const paid = await db.query("SELECT paid_by_wallet FROM orders WHERE id = $1", [extra]);
    expect(paid.rows[0]!.paid_by_wallet).toBe(true);

    // Taking them off again cancels the supplementary order and puts the money back in the wallet.
    const back = (await propose(who, after, e.details)).body.data;
    expect((await decide(back.id, true)).body.data.state).toBe("APPLIED");
    expect(Order.parse((await who.call("GET", `/orders/${extra}`)).body.data).state).toBe("CANCELLED");
    expect((await wallet(who)).balance.minorUnits).toBe(6400);
  });

  it("extra hours are paid the way their own order was, when the event's checkouts paid differently", async () => {
    // Drinks by card first, then the services from the wallet (exact amount): extending the bartender
    // must draw on the wallet, which is empty.
    const who = await customer();
    const start = new Date(Date.now() + 7 * 86_400_000);
    start.setUTCHours(20, 0, 0, 0);
    const d0 = EventDraft.parse(
      (await who.call("POST", "/event-drafts", { packageId: ITEM.rooftop })).body.data
    );
    const d = EventDraft.parse(
      (await who.call("PUT", `/event-drafts/${d0.id}`, { ...d0, dateTime: start.toISOString() })).body.data
    );
    const cart = Cart.parse((await who.call("POST", `/event-drafts/${d.id}/cart`)).body.data);
    const pay = async (lines: Cart["lines"], paymentMethod: string) => {
      const cs = await who.call(
        "POST",
        "/checkout/sessions",
        { cartId: cart.id, selectedLineIds: lines.map((l) => l.id), mode: "PARTIAL" },
        { "idempotency-key": `k-${randomUUID()}` }
      );
      const done = await who.call(
        "POST",
        `/checkout/sessions/${cs.body.data.id}/confirm`,
        { addressId: who.address, window: ASAP, paymentMethod },
        { "idempotency-key": `k-${randomUUID()}` }
      );
      expect(done.body.data?.state, JSON.stringify(done.body)).toMatch(/COMPLETED/);
    };
    const services = cart.lines.filter((l) => l.kind === "SERVICE");
    await pay(
      cart.lines.filter((l) => l.kind !== "SERVICE"),
      "SIM_CARD_OK"
    );
    await credit(
      who.id,
      services.reduce((n, l) => n + l.priceSnapshot.minorUnits * l.quantity, 0)
    );
    await pay(services, "SIM_WALLET");
    const e = (await event(
      who,
      EventRecord.array().parse((await who.call("GET", "/events")).body.data)[0]!.id
    ))!;
    expect((await wallet(who)).balance.minorUnits).toBe(0);

    const r = (await propose(who, e, more(e.details, ITEM.bartender, 1))).body.data;
    const before = await ledgerRows();
    expect((await decide(r.id, true)).body.error?.code).toBe("PAYMENT_SIMULATED_DECLINE");
    expect(await ledgerRows()).toBe(before);
    expect((await wallet(who)).balance.minorUnits).toBe(0);

    // More drinks, though, go on a card-paid supplementary order and need no wallet credit.
    const drinks = (await propose(who, e, more(e.details, ITEM.sparkling, 1), "drinks")).body.data;
    expect((await decide(drinks.id, true)).body.data?.state).toBe("APPLIED");
    expect((await wallet(who)).balance.minorUnits).toBe(0);
  });

  it("two approvals racing on the same version: one applies, the other never does", async () => {
    const { who, event: e } = await rooftopEvent();
    const a = (await propose(who, e, { ...e.details, guestCount: 32 }, "a")).body.data;
    const b = (await propose(who, e, more(e.details, ITEM.sparkling, 1), "b")).body.data;
    const results = await Promise.all([decide(a.id, true), decide(b.id, true)]);
    const states = results.map((x) => x.body.data?.state ?? x.body.error?.code).sort();
    expect(states).toContain("APPLIED");
    expect(states.filter((s) => s === "APPLIED")).toHaveLength(1);
    expect((await event(who, e.id)).version).toBe(2);
    // The loser either became CONFLICT or is still in review; a second decision settles it as CONFLICT.
    const list = EventRevision.array().parse((await who.call("GET", `/events/${e.id}/revisions`)).body.data);
    const loser = list.find((x) => x.state !== "APPLIED")!;
    if (loser.state === "REVIEWING") expect((await decide(loser.id, true)).body.data.state).toBe("CONFLICT");
    else expect(loser.state).toBe("CONFLICT");
  });

  it("a change proposed while the event is cancelled never stays in review", async () => {
    for (let i = 0; i < 4; i++) {
      const { who, event: e } = await rooftopEvent();
      await Promise.all([
        propose(who, e, { ...e.details, guestCount: 33 + i }),
        ops(ACTOR.orgAdmin, "POST", `/partner/events/${e.id}/cancel`, { reason: "Storm" }),
      ]);
      const ev = await event(who, e.id);
      const list = EventRevision.array().parse(
        (await who.call("GET", `/events/${e.id}/revisions`)).body.data
      );
      if (ev.state === "CANCELLED") expect(list.filter((x) => x.state === "REVIEWING")).toEqual([]);
    }
  });
});

describe("the events team's queue", () => {
  it("lists revisions by scope; a store sees those on its events; a driver none", async () => {
    const { who, event: e } = await rooftopEvent();
    const r = (await propose(who, e, { ...e.details, guestCount: 36 })).body.data;
    const ids = async (actorId: string) => {
      const res = await ops(actorId, "GET", "/partner/event-revisions");
      return res.status === 200 ? (res.body.data as EventRevision[]).map((x) => x.id) : res.status;
    };
    expect(await ids(ACTOR.orgAdmin)).toContain(r.id);
    expect(await ids(ACTOR.support)).toContain(r.id);
    expect(await ids(ACTOR.partnerHarbor)).toContain(r.id);
    expect(await ids(ACTOR.driverA)).toBe(403);
    expect(
      (
        await ops(ACTOR.support, "POST", `/partner/event-revisions/${r.id}/decision`, {
          approve: true,
          note: "",
        })
      ).status
    ).toBe(403);
    expect(
      (await ops(ACTOR.orgAdmin, "POST", `/partner/event-revisions/${r.id}/decision`, { approve: true }))
        .status
    ).toBe(422);
    expect((await decide(randomUUID(), true)).status).toBe(404);
  });
});
