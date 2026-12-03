import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type {
  Cart,
  CheckoutSession,
  EventDetails,
  EventDraft,
  EventRecord,
  EventRevision,
  Order,
} from "@bp/contracts";
import {
  apiBackend,
  memoryBackend,
  simulatorBackend,
  type Backend,
  type Outcome,
  feeds,
  timelineOf,
} from "./backends";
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

/** Next week at 8 PM UTC, and the day after: the same times on every backend. */
const at = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setUTCHours(20, 0, 0, 0);
  return d.toISOString();
};
const START = at(7);
const LATER = at(8);

/**
 * An organizer buys a Rooftop Night, then changes it: more guests, more drinks and an extra bartender hour
 * (approved: a supplementary order and a longer booking), a venue change proposed on the old version
 * (conflict, rebased, then rejected), a new date with fewer drinks (approved: moved bookings, the
 * supplementary order undone and a refund), a service cut the team can't apply, and a change left in
 * review when the event is cancelled. A second event is completed with a change still in review.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  const pay = {
    addressId: SEED_ADDRESSES[0]!.id,
    window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
    paymentMethod: "SIM_CARD_OK",
  } as const;
  // Order ids are random per backend, so an event's orders are named by their provider.
  const named = async (o: Outcome<EventRecord>) => {
    if ("error" in o) return o;
    const by = new Map(ok(await b.orders()).map((x: Order) => [x.id, x.providerId]));
    return { ok: { ...o.ok, orderIds: o.ok.orderIds.map((x) => by.get(x) ?? "?").sort() } };
  };
  // Revisions can share a timestamp, so lists are compared in note order (each note is unique per state).
  const sorted = (o: Outcome<EventRevision[]>) =>
    "error" in o
      ? o
      : { ok: [...o.ok].sort((x, y) => x.note.localeCompare(y.note) || x.state.localeCompare(y.state)) };
  const byProvider = (p: Order, q: Order) =>
    p.providerId.localeCompare(q.providerId) || p.total.minorUnits - q.total.minorUnits;
  const buy = async (pkg: string, n: number) => {
    const draft = ok(await b.newDraft(pkg)) as EventDraft;
    const d = ok(
      await b.saveDraft({ ...draft, venue: draft.venue || "Patio", dateTime: START })
    ) as EventDraft;
    const cart = ok(await b.draftToCart(d.id)) as Cart;
    const s = ok(
      await b.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        `rev-create-${n}`
      )
    ) as CheckoutSession;
    ok(await b.confirmCheckout(s.id, pay, `rev-confirm-${n}`));
    return ok(await b.events()).find((e) => e.draftId === d.id)!;
  };

  const event = await buy(ITEM.rooftop, 1);
  const v1 = event.details;
  const drink = v1.items.find((i) => i.kind === "PRODUCT")!;
  const service = v1.items.find((i) => i.kind === "SERVICE")!;
  const change = (d: EventDetails, id: string, by: number) => ({
    ...d,
    items: d.items.map((i) => (i.referenceId === id ? { ...i, quantity: i.quantity + by } : i)),
  });

  // Refusals before anything is in review.
  t.unchanged = await b.propose(event.id, 1, v1, "same");
  t.stale = await b.propose(event.id, 2, { ...v1, guestCount: v1.guestCount + 1 }, "stale");
  t.badDetails = await b.propose(event.id, 1, { ...v1, guestCount: -1 }, "bad");
  t.pastStart = await b.propose(event.id, 1, { ...v1, dateTime: "2020-01-01T20:00:00.000Z" }, "past");
  t.noEvent = await b.propose("f0000000-0000-4000-8000-000000000999", 1, v1, "none");

  // r1: more guests, two more of a drink and an extra bartender hour. r2: a new venue, on the same version.
  const more = change(
    change({ ...v1, guestCount: v1.guestCount + 10 }, drink.referenceId, 2),
    service.referenceId,
    1
  );
  const r1 = ok((t.r1 = await b.propose(event.id, 1, more, "  more guests  "))) as EventRevision;
  const r2 = ok((t.r2 = await b.propose(event.id, 1, { ...v1, venue: "Garden" }, "garden"))) as EventRevision;
  t.supportDecides = await b.ops(ACTOR.support, "decideEventRevision", r1.id, true, "");
  t.storeDecides = await b.ops(ACTOR.partnerHarbor, "decideEventRevision", r1.id, true, "");
  t.rejectWithoutReason = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r1.id, false, "  ");
  t.applied = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r1.id, true, "");
  t.decideAgain = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r1.id, true, "");
  t.afterR1 = await named(await b.event(event.id));
  t.conflict = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r2.id, true, "ok");
  t.rebaseApplied = await b.rebase(r1.id);
  const r3 = ok((t.rebased = await b.rebase(r2.id))) as EventRevision;
  t.rebaseTwice = await b.rebase(r2.id);
  t.withdrawApplied = await b.withdraw(r1.id);
  t.rejected = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r3.id, false, "Garden is booked");

  // r4: the day after, and three fewer of the drink (two off the supplementary order, one off the first).
  const v2 = ok(await b.event(event.id)).details;
  const r4 = ok(
    (t.r4 = await b.propose(event.id, 2, { ...change(v2, drink.referenceId, -3), dateTime: LATER }, "later"))
  ) as EventRevision;
  t.moved = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r4.id, true, "Done");
  t.afterR4 = await named(await b.event(event.id));

  // r5: one bartender hour less can't be applied; it stays in review and the organizer withdraws it.
  const v3 = ok(await b.event(event.id)).details;
  const r5 = ok(
    (t.r5 = await b.propose(event.id, 3, change(v3, service.referenceId, -1), "shorter"))
  ) as EventRevision;
  t.cannotCut = await b.ops(ACTOR.orgAdmin, "decideEventRevision", r5.id, true, "");
  t.stillReviewing = sorted(await b.revisions(event.id));
  t.withdrawn = await b.withdraw(r5.id);

  // r6 is in review when the team cancels the event: it is withdrawn with it.
  t.r6 = await b.propose(event.id, 3, { ...v3, guestCount: v3.guestCount + 1 }, "one more");
  t.cancelled = await named(
    (await b.ops(ACTOR.orgAdmin, "cancelEvent", event.id, "Venue closed")) as Outcome<EventRecord>
  );
  t.proposeOnCancelled = await b.propose(event.id, 3, { ...v3, guestCount: 50 }, "closed");
  t.revisions = sorted(await b.revisions(event.id));

  // A second event goes live with a change in review; completing it withdraws the change.
  const dinner = await buy(ITEM.dinner, 2);
  t.dinnerPreparing = await named(
    (await b.ops(ACTOR.orgAdmin, "advanceEvent", dinner.id, "PREPARING")) as Outcome<EventRecord>
  );
  t.dinnerLive = await named(
    (await b.ops(ACTOR.orgAdmin, "advanceEvent", dinner.id, "LIVE")) as Outcome<EventRecord>
  );
  t.liveChange = await b.propose(
    dinner.id,
    1,
    { ...dinner.details, title: "Dinner by candlelight" },
    "candles"
  );
  t.dinnerCompleted = await named(
    (await b.ops(ACTOR.orgAdmin, "advanceEvent", dinner.id, "COMPLETED")) as Outcome<EventRecord>
  );
  t.dinnerRevisions = sorted(await b.revisions(dinner.id));

  // Who sees which revisions.
  t.adminSees = sorted((await b.ops(ACTOR.orgAdmin, "listEventRevisions")) as Outcome<EventRevision[]>);
  t.harborSees = sorted((await b.ops(ACTOR.partnerHarbor, "listEventRevisions")) as Outcome<EventRevision[]>);
  t.gaslampSees = sorted(
    (await b.ops(ACTOR.partnerGaslamp, "listEventRevisions")) as Outcome<EventRevision[]>
  );
  t.driverSees = await b.ops(ACTOR.driverA, "listEventRevisions");

  const orders = ok(await b.orders()).sort(byProvider);
  t.orders = orders;
  t.bookings = await Promise.all(orders.map((o) => b.orderBookings(o.id)));
  t.inventory = await b.ops(ACTOR.partnerHarbor, "listInventory");
  const wallet = ok(await b.wallet());
  t.wallet = {
    ...wallet,
    entries: [...wallet.entries].sort(
      (p, q) => p.kind.localeCompare(q.kind) || p.amount.minorUnits - q.amount.minorUnits
    ),
  };
  // M6.5c3: what each profile was told, and the event's history.
  t.timeline = await timelineOf(b, event.id);
  t.feeds = await feeds(b, STAFF);
  return t;
}

describe("parity: event revisions behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.unchanged).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.stale).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory.supportDecides).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.applied).toMatchObject({
      ok: { state: "APPLIED", appliedVersion: 2, note: "more guests" },
    });
    expect(memory.conflict).toMatchObject({ ok: { state: "CONFLICT" } });
    expect(memory.rebased).toMatchObject({ ok: { state: "REVIEWING", baseVersion: 2 } });
    expect(memory.rejected).toMatchObject({ ok: { state: "REJECTED", decisionNote: "Garden is booked" } });
    expect(memory.moved).toMatchObject({ ok: { state: "APPLIED", appliedVersion: 3 } });
    expect(memory.cannotCut).toEqual({ error: "VALIDATION_FAILED" });
    expect(memory.withdrawn).toMatchObject({ ok: { state: "WITHDRAWN" } });
    expect(memory.cancelled).toMatchObject({ ok: { state: "CANCELLED" } });
    expect(memory.proposeOnCancelled).toEqual({ error: "INVALID_TRANSITION" });
    const rev = (k: string) => (memory[k] as { ok: EventRevision[] }).ok;
    expect(rev("revisions").find((r) => r.note === "one more")).toMatchObject({ state: "WITHDRAWN" });
    expect(memory.dinnerCompleted).toMatchObject({ ok: { state: "COMPLETED" } });
    expect(rev("dinnerRevisions")).toMatchObject([{ state: "WITHDRAWN" }]);
    // r1 added a supplementary order and lengthened the bartender's booking; r4 undid that order and moved
    // every booking to the new start; the drink reductions were refunded to the card.
    const ids = (k: string) => (memory[k] as { ok: EventRecord }).ok.orderIds;
    expect(ids("afterR1").length).toBe(ids("afterR4").length);
    const orders = memory.orders as Order[];
    expect(orders.filter((o) => o.state === "CANCELLED").length).toBeGreaterThan(0);
    const bookings = (
      memory.bookings as { ok: { itemId: string; hours: number; start: string }[] }[]
    ).flatMap((x) => x.ok);
    expect(bookings.some((x) => x.itemId === ITEM.bartender && x.hours === 5)).toBe(true);
    expect(bookings.filter((x) => x.start === LATER).length).toBeGreaterThan(0);
    const wallet = memory.wallet as { entries: { kind: string; reasonKey: string }[] };
    expect(
      wallet.entries.some((e) => e.kind === "REFUND" && e.reasonKey === "wallet.reason.event_change")
    ).toBe(true);
    const expected = normalize(memory) as Record<string, unknown>;
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory))
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(expected[key]);
    }
  });
});
