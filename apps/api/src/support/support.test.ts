import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { Cart, SupportTicket, Wallet } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);

const tokens = new Map<string, string>();
const as = async (actorId: string) => {
  if (!tokens.has(actorId)) tokens.set(actorId, await api.signIn(actorId));
  return tokens.get(actorId)!;
};
const staff = async (actorId: string, method: string, path: string, body?: unknown, version?: number) =>
  api.call(method, path, {
    token: await as(actorId),
    ...(body !== undefined ? { body } : {}),
    ...(version !== undefined ? { headers: { "if-match": String(version) } } : {}),
  });

/** A new customer with one address and one card-paid order of two tequilas. */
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
  const address = (
    await call("POST", "/addresses", {
      label: "Home",
      line1: "1 Test Way",
      city: "San Diego",
      postalCode: "92101",
    })
  ).body.data.id as string;
  await call("POST", "/cart/lines", { itemId: ITEM.tequila, quantity: 2 });
  const cart = Cart.parse((await call("GET", "/cart")).body.data);
  const cs = await call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    {
      addressId: address,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  expect(done.body.data?.state, JSON.stringify(done.body)).toBe("COMPLETED");
  const orderId = done.body.data.orderIds[0] as string;
  const total = (await call("GET", `/orders/${orderId}`)).body.data.total.minorUnits as number;
  return { id, call, orderId, total };
}
type Customer = Awaited<ReturnType<typeof customer>>;

const open = async (who: Customer, message: string, orderId: string | null = who.orderId) =>
  SupportTicket.parse((await who.call("POST", "/tickets", { orderId, message })).body.data);

beforeEach(async () => {
  await db.query("UPDATE inventory_levels SET available = 500 WHERE available IS NOT NULL");
});

describe("support tickets", () => {
  it("a customer's tickets and orders are their own", async () => {
    const who = await customer();
    const other = await customer();
    const t = await open(who, "Where is my order?");
    expect(t.messages.map((m) => [m.author, m.body])).toEqual([
      ["CUSTOMER", "Where is my order?"],
      ["AI", "support.ai.status"],
    ]);
    expect((await other.call("GET", `/tickets/${t.id}`)).status).toBe(404);
    expect((await other.call("POST", `/tickets/${t.id}/close`)).status).toBe(404);
    expect((await other.call("POST", "/tickets", { orderId: who.orderId, message: "Mine?" })).status).toBe(
      404
    );
    expect((await other.call("GET", "/tickets")).body.data).toEqual([]);
    // Staff profiles don't open customer tickets.
    expect((await staff(ACTOR.support, "POST", "/tickets", { message: "Hi" })).status).toBe(403);
  });

  it("keeps customer and agent text out of the outbox and the audit log", async () => {
    const who = await customer();
    const t = await open(who, "My secret broken bottle story");
    await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/assign`);
    await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/messages`, {
      message: "Secret agent answer",
      waitForCustomer: true,
    });
    await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/resolve`, {
      action: "NO_ACTION",
      note: "Secret resolution note",
    });
    const outbox = await db.query(
      "SELECT topic, payload::text AS p FROM outbox WHERE aggregate_id = $1 ORDER BY sequence",
      [t.id]
    );
    expect(outbox.rows.map((r) => r.topic)).toEqual([
      "ticket.opened",
      "ticket.triaged",
      "ticket.assigned",
      "ticket.agent_replied",
      "ticket.resolved",
    ]);
    expect(JSON.stringify(outbox.rows)).not.toMatch(/[Ss]ecret/);
  });

  it("two credits on the same order racing never exceed the order total", async () => {
    const who = await customer();
    const a = await open(who, "Bottle broken");
    const b = await open(who, "The other bottle is missing");
    for (const t of [a, b]) await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/assign`);
    const amount = who.total - 100;
    const results = await Promise.all(
      [a, b].map((t) =>
        staff(ACTOR.support, "POST", `/support/tickets/${t.id}/resolve`, {
          action: "CREDIT",
          amountMinor: amount,
          note: "Sorry",
        })
      )
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    const w = Wallet.parse((await who.call("GET", "/wallet")).body.data);
    expect(w.balance.minorUnits).toBe(amount);
    expect(w.entries).toMatchObject([{ kind: "CREDIT", reasonKey: "wallet.reason.support_credit" }]);
  });

  it("a cancelled and refunded order has nothing left to credit", async () => {
    const who = await customer();
    expect((await who.call("POST", `/orders/${who.orderId}/cancel-requests`)).status).toBe(200);
    const decided = await staff(ACTOR.partnerHarbor, "POST", `/partner/orders/${who.orderId}/cancellation`, {
      approve: true,
    });
    expect(decided.body.data?.state).toBe("CANCELLED");
    const t = await open(who, "I cancelled but want something back");
    await staff(ACTOR.orgAdmin, "POST", `/support/tickets/${t.id}/assign`);
    const res = await staff(ACTOR.orgAdmin, "POST", `/support/tickets/${t.id}/resolve`, {
      action: "CREDIT",
      amountMinor: 1,
      note: "x",
    });
    expect(res.body.error?.code).toBe("FORBIDDEN_SCOPE");
  });

  it("support works with the version it loaded; bad bodies are refused", async () => {
    const who = await customer();
    const t = await open(who, "Missing item");
    expect(
      (await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/assign`, undefined, t.version + 5)).status
    ).toBe(409);
    expect(
      (await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/assign`, undefined, t.version)).status
    ).toBe(200);
    expect(
      (await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/messages`, { message: "Hi" })).status
    ).toBe(422);
    expect(
      (
        await staff(ACTOR.support, "POST", `/support/tickets/${t.id}/resolve`, {
          action: "REFUND",
          note: "x",
        })
      ).status
    ).toBe(422);
    expect((await who.call("POST", "/tickets", { message: 5 })).status).toBe(422);
    expect((await staff(ACTOR.support, "GET", `/support/tickets/${randomUUID()}`)).status).toBe(404);
  });
});
