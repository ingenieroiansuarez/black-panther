import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type { Cart, CheckoutSession, Order, SupportTicket } from "@bp/contracts";
import { apiBackend, memoryBackend, simulatorBackend, type Backend, type Outcome, feeds } from "./backends";
import { normalize } from "./normalize";

const STAFF = [
  ACTOR.partnerHarbor,
  ACTOR.partnerGaslamp,
  ACTOR.bartender1,
  ACTOR.djCoastal,
  ACTOR.partnerEventCo,
  ACTOR.driverA,
  ACTOR.dispatcher,
  ACTOR.support,
  ACTOR.orgAdmin,
];

const ok = <T>(o: Outcome<T>): T => {
  if ("error" in o) throw new Error(`expected success, got ${o.error}`);
  return o.ok;
};

/**
 * A customer buys two bottles of tequila and asks for help three times: where the order is (Panther AI
 * shares the status and the customer marks it solved), a broken bottle (support assigns, asks back,
 * credits part of the order, the customer reopens, an admin steps in and arranges a redelivery), and a
 * question with no order. Refusals on the way: blank messages, someone else's ticket, stale versions,
 * a credit above what is left of the order, a credit without an order, and staff without the right.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  // Tickets can share a timestamp, so lists are compared in the order of their first message.
  const sorted = (o: Outcome<SupportTicket[]>) =>
    "error" in o
      ? o
      : { ok: [...o.ok].sort((x, y) => x.messages[0]!.body.localeCompare(y.messages[0]!.body)) };
  const ops = (actor: string, op: string, ...args: unknown[]) =>
    (b.ops as (...a: unknown[]) => Promise<Outcome<SupportTicket>>)(actor, op, ...args);
  const v = (o: Outcome<SupportTicket>) => ok(o).version;

  ok(await b.addToCart(ITEM.tequila, 2));
  const cart = ok(await b.cart()) as Cart;
  const s = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "tk-create"
    )
  ) as CheckoutSession;
  ok(
    await b.confirmCheckout(
      s.id,
      {
        addressId: SEED_ADDRESSES[0]!.id,
        window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
        paymentMethod: "SIM_CARD_OK",
      },
      "tk-confirm"
    )
  );
  const order = (ok(await b.orders()) as Order[])[0]!;

  // Refusals on opening.
  t.blank = await b.openTicket(order.id, "   ");
  t.unknownOrder = await b.openTicket("f0000000-0000-4000-8000-000000000999", "Where is it?");
  t.noTicket = await b.ticket("f0000000-0000-4000-8000-000000000999");

  // 1. Where is my order? The AI shares the status; the customer says it's solved and closes it.
  const t1 = ok((t.status = await b.openTicket(order.id, "  Where is my order?  ")));
  t.solved = await b.ticketSolved(t1.id);
  t.replyResolved = await b.replyTicket(t1.id, "Thanks");
  t.closed = await b.closeTicket(t1.id);
  t.reopenClosed = await b.reopenTicket(t1.id, "Again");

  // 2. A broken bottle: a person has to look.
  const t2 = ok((t.damaged = await b.openTicket(order.id, "One bottle arrived broken")));
  t.driverQueue = await b.ops(ACTOR.driverA, "listTickets");
  t.storeQueue = await b.ops(ACTOR.partnerHarbor, "listTickets");
  t.driverAssigns = await ops(ACTOR.driverA, "assignTicket", t2.id);
  t.replyUnassigned = await ops(ACTOR.support, "replyTicket", t2.id, "Hi", false);
  const a1 = (t.assigned = await ops(ACTOR.support, "assignTicket", t2.id, t2.version));
  t.assignAgain = await ops(ACTOR.support, "assignTicket", t2.id);
  t.staleAssign = await ops(ACTOR.orgAdmin, "assignTicket", t2.id, t2.version);
  t.blankAgentReply = await ops(ACTOR.support, "replyTicket", t2.id, "  ", true);
  const asked = (t.asked = await ops(
    ACTOR.support,
    "replyTicket",
    t2.id,
    "Can you send a photo?",
    true,
    v(a1)
  ));
  t.askedTwice = await ops(ACTOR.support, "replyTicket", t2.id, "Any photo?", true, v(asked));
  t.customerAnswers = await b.replyTicket(t2.id, "Here it is");
  t.blankNote = await ops(ACTOR.support, "resolveTicket", t2.id, {
    action: "CREDIT",
    amountMinor: 100,
    note: " ",
  });
  t.tooMuch = await ops(ACTOR.support, "resolveTicket", t2.id, {
    action: "CREDIT",
    amountMinor: order.total.minorUnits + 1,
    note: "Sorry",
  });
  t.zeroCredit = await ops(ACTOR.support, "resolveTicket", t2.id, {
    action: "CREDIT",
    amountMinor: 0,
    note: "x",
  });
  t.credited = await ops(ACTOR.support, "resolveTicket", t2.id, {
    action: "CREDIT",
    amountMinor: 1000,
    note: "Sorry about the bottle",
  });
  t.reopenBlank = await b.reopenTicket(t2.id, " ");
  t.reopened = await b.reopenTicket(t2.id, "The other bottle leaks too");
  t.supportResolvesUnassigned = await ops(ACTOR.support, "resolveTicket", t2.id, {
    action: "NO_ACTION",
    note: "x",
  });
  t.adminAssigns = await ops(ACTOR.orgAdmin, "assignTicket", t2.id);
  // What is left of the order after the first credit is the most a second one may give.
  t.overLeft = await ops(ACTOR.orgAdmin, "resolveTicket", t2.id, {
    action: "CREDIT",
    amountMinor: order.total.minorUnits - 1000 + 1,
    note: "More",
  });
  t.redelivery = await ops(ACTOR.orgAdmin, "resolveTicket", t2.id, {
    action: "REDELIVERY",
    note: "Sending a new one",
  });

  // 3. A question with no order: an admin steps in and resolves it; a credit needs an order.
  const t3 = ok((t.question = await b.openTicket(null, "Do you deliver on holidays?")));
  t.creditNoOrder = await ops(ACTOR.orgAdmin, "resolveTicket", t3.id, {
    action: "CREDIT",
    amountMinor: 100,
    note: "x",
  });
  t.answered = await ops(ACTOR.orgAdmin, "resolveTicket", t3.id, { action: "NO_ACTION", note: "Yes, we do" });

  t.mine = sorted(await b.tickets());
  t.supportQueue = sorted((await b.ops(ACTOR.support, "listTickets")) as Outcome<SupportTicket[]>);
  t.supportReads = await ops(ACTOR.support, "getTicket", t1.id);
  t.wallet = await b.wallet();
  // M6.5c3: what each profile was told; reading moves forward only and never past the journal.
  t.feeds = await feeds(b, STAFF);
  const mine = await b.notifications();
  const newest = "error" in mine ? 0 : (mine.ok.items[0]?.sequence ?? 0);
  t.badRead = await b.markRead(-1);
  t.customerReadsAll = "error" in (await b.markRead(newest)) ? "failed" : await feeds(b, []);
  t.customerReadsBack = "error" in (await b.markRead(0)) ? "failed" : await feeds(b, []);
  t.supportReadsAll =
    "error" in (await b.ops(ACTOR.support, "markNotificationsRead", 10_000_000))
      ? "failed"
      : await feeds(b, [ACTOR.support]);
  t.driverRead = await b.ops(ACTOR.driverA, "markNotificationsRead", 1);
  return t;
}

describe("parity: support tickets behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.blank).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.status).toMatchObject({
      ok: { state: "TRIAGED", category: "ORDER_STATUS", ai: { suggestion: "SHARE_STATUS" } },
    });
    expect(memory.closed).toMatchObject({ ok: { state: "CLOSED" } });
    expect(memory.damaged).toMatchObject({ ok: { category: "DAMAGED", ai: { requiresHuman: true } } });
    expect(memory.driverQueue).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.replyUnassigned).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.staleAssign).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory.customerAnswers).toMatchObject({ ok: { state: "ASSIGNED" } });
    expect(memory.tooMuch).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.credited).toMatchObject({ ok: { state: "RESOLVED", resolution: { action: "CREDIT" } } });
    expect(memory.overLeft).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.redelivery).toMatchObject({
      ok: { state: "RESOLVED", resolution: { action: "REDELIVERY" } },
    });
    expect(memory.creditNoOrder).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.wallet).toMatchObject({ ok: { balance: { minorUnits: 1000 } } });
    // Notifications: the customer heard about the agent's replies and resolutions, support about
    // new and reopened requests; reading moves forward only; a driver has no feed.
    const f = memory.feeds as Record<string, { ok: { unread: number; items: { type: string }[] } }>;
    expect(f.customer!.ok.items.map((n) => n.type)).toContain("ticket_resolved");
    expect(f[ACTOR.support]!.ok.items.map((n) => n.type)).toContain("ticket_reopened");
    expect(f[ACTOR.driverA]).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.badRead).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.customerReadsAll).toMatchObject({ customer: { ok: { unread: 0 } } });
    expect(memory.customerReadsBack).toMatchObject({ customer: { ok: { unread: 0 } } });
    expect(memory.supportReadsAll).toMatchObject({ [ACTOR.support]: { ok: { unread: 0 } } });
    expect(memory.driverRead).toEqual({ error: "FORBIDDEN_SCOPE" });
    const expected = normalize(memory) as Record<string, unknown>;
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory))
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(expected[key]);
    }
  });
});
