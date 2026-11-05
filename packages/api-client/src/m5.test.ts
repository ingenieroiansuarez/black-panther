import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, isApiError, type MockApi } from "./index";

let clock = new Date("2026-11-05T20:00:00Z");

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (isApiError(e)) return e.code;
    throw e;
  }
  return "OK";
}

function world() {
  clock = new Date("2026-11-05T20:00:00Z");
  const api = createMockApi({ now: () => clock });
  return {
    api,
    admin: api.ops(ACTOR.orgAdmin),
    harbor: api.ops(ACTOR.partnerHarbor),
    gaslamp: api.ops(ACTOR.partnerGaslamp),
    dispatcher: api.ops(ACTOR.dispatcher),
    support: api.ops(ACTOR.support),
  };
}

const confirm = {
  addressId: SEED_ADDRESSES[0]!.id,
  window: { kind: "ASAP" as const, timeZone: "America/Los_Angeles" as const },
  paymentMethod: "SIM_CARD_OK" as const,
};

async function checkoutAll(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return api.confirmCheckout(cs.id, confirm, `${key}-confirm`);
}

async function roseOrder(w: ReturnType<typeof world>, qty = 2) {
  await w.api.addToCart(ITEM.sparkling, qty);
  const done = await checkoutAll(w.api, "rose-order");
  return (await w.api.getOrder(done.orderIds[0]!))!;
}

describe("substitutions (REQ-SUB-01, E2E-004)", () => {
  it("partner reports a short item, Panther AI proposes a same-provider alternative, the order waits", async () => {
    const w = world();
    const o = await roseOrder(w);
    await w.harbor.acceptOrder(o.id);
    expect(await code(w.gaslamp.reportShortage(o.id, ITEM.sparkling, "Shelf empty"))).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.harbor.reportShortage(o.id, ITEM.sparkling, " "))).toBe("VALIDATION_FAILED");
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    expect(sub.state).toBe("AWAITING_APPROVAL");
    expect(sub.proposedItemId).toBe(ITEM.cava);
    expect(sub.rationale).toContain("sub.why.similar");
    expect((await w.api.getItem(ITEM.sparkling)).available).toBe(0);
    // No silent change: the order keeps the original line and cannot be prepared.
    expect((await w.api.getOrder(o.id)).lines[0]!.itemId).toBe(ITEM.sparkling);
    expect(await code(w.harbor.startPreparing(o.id))).toBe("SUBSTITUTION_APPROVAL_REQUIRED");
    expect(await code(w.harbor.reportShortage(o.id, ITEM.sparkling, "again"))).toBe("VALIDATION_FAILED");
  });

  it("approval revalidates stock, swaps the line and recalculates the total", async () => {
    const w = world();
    const o = await roseOrder(w);
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    const cavaBefore = (await w.api.getItem(ITEM.cava)).available!;
    expect(await code(w.api.decideSubstitution(sub.id, true, sub.version + 5))).toBe("VERSION_CONFLICT");
    const done = await w.api.decideSubstitution(sub.id, true, sub.version);
    expect(done.state).toBe("APPROVED");
    const after = await w.api.getOrder(o.id);
    expect(after.lines[0]).toMatchObject({ itemId: ITEM.cava, quantity: 2 });
    expect(after.total.minorUnits).toBe(2 * 2800);
    expect((await w.api.getItem(ITEM.cava)).available).toBe(cavaBefore - 2);
    expect(await code(w.api.decideSubstitution(sub.id, true))).toBe("INVALID_TRANSITION");
    await w.harbor.acceptOrder(o.id);
    expect((await w.harbor.startPreparing(o.id)).state).toBe("PREPARING");
  });

  it("approval fails cleanly when the alternative sold out meanwhile", async () => {
    const w = world();
    const o = await roseOrder(w);
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    const inv = (await w.harbor.listInventory()).find((i) => i.itemId === ITEM.cava)!;
    await w.harbor.adjustInventory(ITEM.cava, 1, inv.version);
    expect(await code(w.api.decideSubstitution(sub.id, true))).toBe("AVAILABILITY_CHANGED");
    expect((await w.api.listSubstitutions())[0]!.state).toBe("AWAITING_APPROVAL");
    expect((await w.api.getOrder(o.id)).lines[0]!.itemId).toBe(ITEM.sparkling);
  });

  it("removing the only item cancels the order with a simulated refund; expiry removes it too", async () => {
    const w = world();
    const o = await roseOrder(w);
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    expect((await w.api.decideSubstitution(sub.id, false)).state).toBe("REJECTED");
    expect((await w.api.getOrder(o.id)).state).toBe("CANCELLED");
    const journal = (await w.admin.listAudit()).map((e) => e.eventType);
    expect(journal).toContain("order.refund_simulated");

    const w2 = world();
    await w2.api.addToCart(ITEM.sparkling, 1);
    await w2.api.addToCart(ITEM.tequila, 1);
    const done = await checkoutAll(w2.api, "two-lines");
    const sub2 = await w2.harbor.reportShortage(done.orderIds[0]!, ITEM.tequila, "Bottle broke");
    expect(sub2.proposedItemId).toBeNull();
    expect(sub2.rationale).toEqual(["sub.why.noneSimilar"]);
    expect(await code(w2.api.decideSubstitution(sub2.id, true))).toBe("VALIDATION_FAILED");
    await w2.admin.sim.advanceClock(31);
    expect((await w2.api.listSubstitutions())[0]!.state).toBe("EXPIRED");
    const left = await w2.api.getOrder(done.orderIds[0]!);
    expect(left.lines.map((l) => l.itemId)).toEqual([ITEM.sparkling]);
    expect(left.total.minorUnits).toBe(3200);
  });
});

async function eventWorld() {
  const w = world();
  const d = await w.api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
  await w.api.addEventDraftToCart(d.id);
  await checkoutAll(w.api, "event-order");
  const [event] = await w.api.listEvents();
  return { ...w, event: event! };
}

describe("event workspace and revisions (REQ-EVT-02, E2E-007)", () => {
  it("checkout of an event draft opens a workspace with tasks; ticks never bump the version", async () => {
    const { api, event } = await eventWorld();
    expect(event).toMatchObject({ state: "CONFIRMED", version: 1 });
    expect(event.details.guestCount).toBe(30);
    expect(event.orderIds.length).toBeGreaterThan(0);
    const ticked = await api.setEventTask(event.id, event.tasks[0]!.id, true);
    expect(ticked.tasks[0]!.done).toBe(true);
    expect(ticked.version).toBe(1);
  });

  it("two revisions on the same base: the first applies, the second conflicts and rebases", async () => {
    const { api, admin, support, event } = await eventWorld();
    const more = { ...event.details, guestCount: 40 };
    const later = { ...event.details, durationHours: event.details.durationHours + 1 };
    expect(
      await code(api.proposeEventRevision(event.id, { baseVersion: 1, details: event.details, note: "" }))
    ).toBe("VALIDATION_FAILED");
    const r1 = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: more,
      note: "Ten more friends",
    });
    const r2 = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: later,
      note: "Stay an hour more",
    });
    expect(r1.state).toBe("REVIEWING");
    expect(r1.impact.guestDelta).toBe(10);
    expect(r2.impact.durationDelta).toBe(1);

    expect(await code(support.decideEventRevision(r1.id, true, ""))).toBe("FORBIDDEN_SCOPE");
    expect(await code(admin.decideEventRevision(r1.id, false, " "))).toBe("VALIDATION_FAILED");
    const applied = await admin.decideEventRevision(r1.id, true, "");
    expect(applied).toMatchObject({ state: "APPLIED", appliedVersion: 2 });
    expect((await api.getEvent(event.id)).details.guestCount).toBe(40);

    const conflicted = await admin.decideEventRevision(r2.id, true, "");
    expect(conflicted.state).toBe("CONFLICT");
    expect((await api.getEvent(event.id)).version).toBe(2);
    // A stale proposal is refused up front, too.
    expect(await code(api.proposeEventRevision(event.id, { baseVersion: 1, details: later, note: "" }))).toBe(
      "VERSION_CONFLICT"
    );

    const rebased = await api.rebaseEventRevision(r2.id);
    expect(rebased).toMatchObject({ baseVersion: 2, rebasedFrom: r2.id, state: "REVIEWING" });
    // The rebase keeps r1's guests and adds only r2's own change.
    expect(rebased.details.guestCount).toBe(40);
    expect(rebased.details.durationHours).toBe(event.details.durationHours + 1);
    expect(await code(api.rebaseEventRevision(r2.id))).toBe("VALIDATION_FAILED");
    expect((await admin.decideEventRevision(rebased.id, true, "OK")).state).toBe("APPLIED");
    const final = await api.getEvent(event.id);
    expect(final).toMatchObject({ version: 3 });
    expect(final.details).toMatchObject({ guestCount: 40, durationHours: event.details.durationHours + 1 });

    const journal = (await admin.listAudit()).map((e) => e.eventType);
    for (const t of [
      "event.revision.proposed",
      "event.revision.conflict",
      "event.revision.applied",
      "event.updated",
    ])
      expect(journal).toContain(t);
  });

  it("an event can be revised while LIVE, not after it completes", async () => {
    const { api, admin, event } = await eventWorld();
    await admin.advanceEvent(event.id, "PREPARING");
    await admin.advanceEvent(event.id, "LIVE");
    const r = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: { ...event.details, guestCount: 32 },
      note: "Two walk-ins",
    });
    await admin.advanceEvent(event.id, "COMPLETED");
    expect((await api.listEventRevisions(event.id)).find((x) => x.id === r.id)!.state).toBe("WITHDRAWN");
    expect(
      await code(
        api.proposeEventRevision(event.id, {
          baseVersion: 1,
          details: { ...event.details, guestCount: 33 },
          note: "",
        })
      )
    ).toBe("INVALID_TRANSITION");
    expect(await code(admin.advanceEvent(event.id, "LIVE"))).toBe("INVALID_TRANSITION");
  });
});

describe("support (REQ-COM-01, E2E-009)", () => {
  it("AI answers status questions itself and hands money questions to a person", async () => {
    const w = world();
    const o = await roseOrder(w);
    const status = await w.api.openTicket({ orderId: o.id, message: "Where is my order?" });
    expect(status).toMatchObject({ state: "TRIAGED", category: "ORDER_STATUS" });
    expect(status.messages.at(-1)).toMatchObject({
      author: "AI",
      body: "support.ai.status",
      params: { state: "CREATED" },
    });
    expect((await w.api.markTicketSolved(status.id)).state).toBe("RESOLVED");
    expect((await w.api.closeTicket(status.id)).state).toBe("CLOSED");

    const missing = await w.api.openTicket({ orderId: o.id, message: "One bottle is missing from my bag" });
    expect(missing).toMatchObject({ category: "MISSING_ITEM", ai: { requiresHuman: true } });
    expect(await code(w.api.openTicket({ orderId: null, message: "   " }))).toBe("VALIDATION_FAILED");
  });

  it("only an assigned agent resolves, credits are capped at the order total, and partners see nothing", async () => {
    const w = world();
    const o = await roseOrder(w);
    const t = await w.api.openTicket({ orderId: o.id, message: "One bottle is missing" });
    expect(await code(w.harbor.listTickets())).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.dispatcher.getTicket(t.id))).toBe("FORBIDDEN_SCOPE");
    expect(await code(w.support.resolveTicket(t.id, { action: "CREDIT", amountMinor: 100, note: "x" }))).toBe(
      "FORBIDDEN_SCOPE"
    );
    const mine = await w.support.assignTicket(t.id, t.version);
    expect(mine).toMatchObject({ state: "ASSIGNED", assigneeId: ACTOR.support });
    const asked = await w.support.replyTicket(t.id, "Which bottle is missing?", true, mine.version);
    expect(asked.state).toBe("WAITING_CUSTOMER");
    const answered = await w.api.replyTicket(t.id, "The rosé");
    expect(answered.state).toBe("ASSIGNED");
    expect(
      await code(
        w.support.resolveTicket(t.id, { action: "CREDIT", amountMinor: o.total.minorUnits + 1, note: "x" })
      )
    ).toBe("FORBIDDEN_SCOPE");
    expect(
      await code(w.support.resolveTicket(t.id, { action: "CREDIT", amountMinor: 3200, note: " " }))
    ).toBe("VALIDATION_FAILED");
    const done = await w.support.resolveTicket(t.id, {
      action: "CREDIT",
      amountMinor: 3200,
      note: "Credit one bottle",
    });
    expect(done.state).toBe("RESOLVED");
    expect(done.resolution).toMatchObject({
      action: "CREDIT",
      amount: { minorUnits: 3200 },
      byActorId: ACTOR.support,
    });
    expect((await w.admin.listAudit()).map((e) => e.eventType)).toContain("ticket.credit_simulated");

    const again = await w.api.reopenTicket(t.id, "Still missing the ice too");
    expect(again).toMatchObject({ state: "REOPENED", assigneeId: null });
    expect((await w.support.assignTicket(t.id)).state).toBe("ASSIGNED");
  });
});

describe("M5.1 review fixes", () => {
  it("rejecting an order retires its pending proposal; the clock and other orders keep working", async () => {
    const w = world();
    const o = await roseOrder(w, 1);
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    await w.harbor.rejectOrder(o.id, "Closing early");
    expect((await w.api.listSubstitutions()).find((x) => x.id === sub.id)!.state).toBe("EXPIRED");
    expect(await code(w.admin.sim.advanceClock(31))).toBe("OK");
    expect((await w.api.getOrder(o.id)).state).toBe("REJECTED");
    expect(await code(w.api.decideSubstitution(sub.id, true))).toBe("INVALID_TRANSITION");
  });

  it("approving a replacement the order already has merges into that line", async () => {
    const w = world();
    await w.api.addToCart(ITEM.sparkling, 2);
    await w.api.addToCart(ITEM.cava, 1);
    const done = await checkoutAll(w.api, "merge-order");
    const o = await w.api.getOrder(done.orderIds[0]!);
    const sub = await w.harbor.reportShortage(o.id, ITEM.sparkling, "Shelf empty");
    await w.api.decideSubstitution(sub.id, true, sub.version);
    const after = await w.api.getOrder(o.id);
    expect(after.lines).toHaveLength(1);
    expect(after.lines[0]).toMatchObject({ itemId: ITEM.cava, quantity: 3 });
    expect(after.total.minorUnits).toBe(3 * 2800);
  });

  it("a LIVE event past its start can still change guests; only rescheduling must be in the future", async () => {
    const { api, admin, event } = await eventWorld();
    await admin.advanceEvent(event.id, "PREPARING");
    await admin.advanceEvent(event.id, "LIVE");
    await admin.sim.advanceClock(3 * 24 * 60);
    const r = await api.proposeEventRevision(event.id, {
      baseVersion: 1,
      details: { ...event.details, guestCount: event.details.guestCount + 5 },
      note: "",
    });
    expect(r.state).toBe("REVIEWING");
    await api.withdrawEventRevision(r.id);
    const past = new Date(Date.parse(event.details.dateTime) + 60 * 60 * 1000).toISOString();
    expect(
      await code(
        api.proposeEventRevision(event.id, {
          baseVersion: 1,
          details: { ...event.details, dateTime: past },
          note: "",
        })
      )
    ).toBe("VALIDATION_FAILED");
  });

  it("checking out an event's lines in two parts links both orders to one workspace", async () => {
    const w = world();
    const d = await w.api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    const cart = await w.api.addEventDraftToCart(d.id);
    expect(cart.lines.length).toBeGreaterThan(1);
    const [first, ...rest] = cart.lines;
    for (const [i, ids] of [[first!.id], rest.map((l) => l.id)].entries()) {
      const cs = await w.api.createCheckout(
        { cartId: cart.id, selectedLineIds: ids, mode: i === 0 ? "PARTIAL" : "COMBINED" },
        `part-${i}-create`
      );
      await w.api.confirmCheckout(cs.id, confirm, `part-${i}-confirm`);
    }
    const events = await w.api.listEvents();
    expect(events).toHaveLength(1);
    expect(events[0]!.version).toBe(1);
    expect(events[0]!.orderIds.length).toBe((await w.api.listOrders()).length);
  });
});
