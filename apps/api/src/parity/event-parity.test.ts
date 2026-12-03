import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type { Cart, CheckoutSession, EventDraft, EventRecord, Order } from "@bp/contracts";
import { apiBackend, memoryBackend, simulatorBackend, type Backend, type Outcome } from "./backends";
import { normalize } from "./normalize";

const ok = <T>(o: Outcome<T>): T => {
  if ("error" in o) throw new Error(`expected success, got ${o.error}`);
  return o.ok;
};

/** Next week at 8 PM UTC: the same start on every backend. */
const START = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000);
  d.setUTCHours(20, 0, 0, 0);
  return d.toISOString();
})();

/**
 * An organizer drafts a Rooftop Night from the package and another event from a prompt, quotes them,
 * buys the drinks first and the services later (the event opens, then links the later orders), works
 * the checklist and chats with the events team; the team moves the event forward, a provider looks
 * in, and finally the team cancels it with every order refunded. Refusals on the way.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  const pay = {
    addressId: SEED_ADDRESSES[0]!.id,
    window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
    paymentMethod: "SIM_CARD_OK",
  } as const;
  // Order ids are random per backend, so an event's orders are named by their provider.
  const providerOf = async () => new Map(ok(await b.orders()).map((o: Order) => [o.id, o.providerId]));
  const named = async (o: Outcome<EventRecord | EventRecord[]>) => {
    if ("error" in o) return o;
    const by = await providerOf();
    const fix = (e: EventRecord) => ({ ...e, orderIds: e.orderIds.map((x) => by.get(x) ?? "?").sort() });
    return { ok: Array.isArray(o.ok) ? o.ok.map(fix) : fix(o.ok) };
  };

  // Drafts.
  const blank = ok((t.blank = await b.newDraft())) as EventDraft;
  t.blankToCart = await b.draftToCart(blank.id);
  t.unknownPackage = await b.newDraft(ITEM.tequila);
  const pkg = ok((t.package = await b.newDraft(ITEM.rooftop))) as EventDraft;
  const d = ok((t.saved = await b.saveDraft({ ...pkg, dateTime: START }))) as EventDraft;
  t.reread = await b.draft(d.id);
  t.quote = await b.quote(d.id);
  t.prompt = await b.draftFromPrompt("Rooftop birthday for 30 guests on Saturday, with a DJ");
  t.emptyPrompt = await b.draftFromPrompt("   ");

  // Drinks first (partial checkout): the event opens with the drinks' orders.
  const cart = ok((t.toCart = await b.draftToCart(d.id))) as Cart;
  const drinks = cart.lines.filter((l) => l.kind === "PRODUCT").map((l) => l.id);
  const s1 = ok(
    await b.createCheckout({ cartId: cart.id, selectedLineIds: drinks, mode: "PARTIAL" }, "ev-create-1")
  ) as CheckoutSession;
  t.firstCheckout = await b.confirmCheckout(s1.id, pay, "ev-confirm-1");
  t.afterDrinks = await named(await b.events());
  // Then the services: their orders join the same event, booked for its start.
  const rest = ok(await b.cart()).lines.map((l) => l.id);
  const s2 = ok(
    await b.createCheckout({ cartId: cart.id, selectedLineIds: rest, mode: "COMBINED" }, "ev-create-2")
  ) as CheckoutSession;
  t.secondCheckout = await b.confirmCheckout(s2.id, pay, "ev-confirm-2");
  const event = ok(await b.events())[0]!;
  t.event = await named(await b.event(event.id));
  const orders = ok(await b.orders()).sort((p: Order, q: Order) => p.providerId.localeCompare(q.providerId));
  t.bookings = await Promise.all(orders.map((o) => b.orderBookings(o.id)));

  // Checklist and chat.
  t.tick = await named(await b.setTask(event.id, event.tasks[0]!.id, true));
  t.untick = await named(await b.setTask(event.id, event.tasks[0]!.id, false));
  t.noTask = await b.setTask(event.id, "f0000000-0000-4000-8000-000000000998", true);
  t.blankMessage = await b.postMessage(event.id, "   ");
  t.longMessage = await b.postMessage(event.id, "x".repeat(1001));
  t.message = await b.postMessage(event.id, "  Can the DJ start at 7?  ");
  t.teamReply = await b.ops(ACTOR.orgAdmin, "postEventMessage", event.id, "Yes, noted.");
  t.supportReply = await b.ops(ACTOR.support, "postEventMessage", event.id, "Hi");
  t.thread = await b.messages(event.id);
  t.supportReads = await b.ops(ACTOR.support, "listEventMessages", event.id);
  t.storeReads = await b.ops(ACTOR.partnerHarbor, "listEventMessages", event.id);

  // Who sees the event.
  t.adminSees = await named((await b.ops(ACTOR.orgAdmin, "listEvents")) as Outcome<EventRecord[]>);
  t.harborSees = await named((await b.ops(ACTOR.partnerHarbor, "listEvents")) as Outcome<EventRecord[]>);
  t.gaslampSees = await named((await b.ops(ACTOR.partnerGaslamp, "listEvents")) as Outcome<EventRecord[]>);
  t.driverSees = await b.ops(ACTOR.driverA, "listEvents");

  // The team moves it forward, then cancels it.
  t.storeAdvances = await b.ops(ACTOR.partnerHarbor, "advanceEvent", event.id, "PREPARING");
  t.advanceToCancel = await b.ops(ACTOR.orgAdmin, "advanceEvent", event.id, "CANCELLED");
  t.skipAhead = await b.ops(ACTOR.orgAdmin, "advanceEvent", event.id, "LIVE");
  t.hold = await named(
    (await b.ops(ACTOR.orgAdmin, "advanceEvent", event.id, "ON_HOLD")) as Outcome<EventRecord>
  );
  t.resume = await named(
    (await b.ops(ACTOR.orgAdmin, "advanceEvent", event.id, "CONFIRMED")) as Outcome<EventRecord>
  );
  t.blankReason = await b.ops(ACTOR.orgAdmin, "cancelEvent", event.id, "  ");
  t.supportCancels = await b.ops(ACTOR.support, "cancelEvent", event.id, "Rain");
  t.cancelled = await named(
    (await b.ops(ACTOR.orgAdmin, "cancelEvent", event.id, "Venue closed")) as Outcome<EventRecord>
  );
  t.cancelAgain = await b.ops(ACTOR.orgAdmin, "cancelEvent", event.id, "Again");
  t.chatClosed = await b.postMessage(event.id, "Why?");
  t.ordersAtEnd = ok(await b.orders()).sort((p: Order, q: Order) => p.providerId.localeCompare(q.providerId));
  t.bookingsAtEnd = await Promise.all(orders.map((o) => b.orderBookings(o.id)));
  t.inventory = await b.ops(ACTOR.partnerHarbor, "listInventory");
  // The refunds are taken in order id order, which is random per backend: compare them by kind and amount.
  const wallet = ok(await b.wallet());
  t.wallet = {
    ...wallet,
    entries: [...wallet.entries].sort(
      (p, q) => p.kind.localeCompare(q.kind) || p.amount.minorUnits - q.amount.minorUnits
    ),
  };
  return t;
}

describe("parity: private events behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.blankToCart).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.unknownPackage).toEqual({ error: "RESOURCE_NOT_FOUND" });
    expect(memory.quote).toMatchObject({ ok: { confirmable: true } });
    expect(memory.firstCheckout).toMatchObject({ ok: { state: "PARTIALLY_COMPLETED" } });
    expect(memory.event).toMatchObject({ ok: { state: "CONFIRMED", version: 1 } });
    expect((memory.event as { ok: EventRecord }).ok.orderIds.length).toBeGreaterThan(2);
    expect(memory.storeReads).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.advanceToCancel).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.cancelled).toMatchObject({ ok: { state: "CANCELLED" } });
    expect(memory.chatClosed).toEqual({ error: "INVALID_TRANSITION" });
    const expected = normalize(memory) as Record<string, unknown>;
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory))
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(expected[key]);
    }
  });
});
