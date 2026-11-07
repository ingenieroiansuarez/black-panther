import type { EventDetails } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, isApiError, type MockApi } from "./index";

/* ADR-027: the four product rules accepted on 2026-11-07, built in the prototype as M5.5. */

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

/** A rooftop birthday: a mixologist (confirms by hand), a DJ (confirms automatically) and drinks. */
async function eventWorld() {
  clock = new Date("2026-11-05T20:00:00Z");
  const api = createMockApi({ now: () => clock });
  const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
  await api.addEventDraftToCart(d.id);
  await checkoutAll(api, "m55-event");
  const [event] = await api.listEvents();
  const orders = await Promise.all(event!.orderIds.map((id) => api.getOrder(id)));
  const bookings = (await Promise.all(event!.orderIds.map((id) => api.listOrderBookings(id)))).flat();
  return {
    api,
    event: event!,
    orders,
    bartenderBooking: bookings.find((b) => b.itemId === ITEM.bartender)!,
    djBooking: bookings.find((b) => b.itemId === ITEM.dj)!,
    admin: api.ops(ACTOR.orgAdmin),
    harbor: api.ops(ACTOR.partnerHarbor),
    bartender: api.ops(ACTOR.bartender1),
    dj: api.ops(ACTOR.djCoastal),
    eventCo: api.ops(ACTOR.partnerEventCo),
  };
}

async function revise(w: Awaited<ReturnType<typeof eventWorld>>, details: typeof w.event.details) {
  const r = await w.api.proposeEventRevision(w.event.id, { baseVersion: w.event.version, details, note: "" });
  return w.admin.decideEventRevision(r.id, true, "OK");
}

const hoursOf = (details: EventDetails, id: string, hours: number): EventDetails => ({
  ...details,
  items: details.items.map((i) => (i.referenceId === id ? { ...i, quantity: hours } : i)),
});

describe("services bought for an event start when the event does", () => {
  it("books the mixologist and the DJ at the event's time, not the checkout's", async () => {
    const w = await eventWorld();
    expect(w.bartenderBooking).toMatchObject({
      start: w.event.details.dateTime,
      state: "PENDING_ACCEPTANCE",
    });
    expect(w.djBooking).toMatchObject({ start: w.event.details.dateTime, state: "CONFIRMED" });
    expect(await code(w.api.listOrderBookings("00000000-0000-4000-8000-000000000000"))).toBe(
      "RESOURCE_NOT_FOUND"
    );
  });
});

describe("rule 1: cancelling an event cancels its orders and bookings, with refunds", () => {
  it("cancels every open order, refunds each, frees the stock and the professionals' calendars", async () => {
    const w = await eventWorld();
    const roseBefore = (await w.api.getItem(ITEM.sparkling)).available!;
    const pending = await w.api.proposeEventRevision(w.event.id, {
      baseVersion: 1,
      details: { ...w.event.details, guestCount: 31 },
      note: "",
    });
    expect(await code(w.admin.advanceEvent(w.event.id, "CANCELLED"))).toBe("VALIDATION_FAILED");
    expect(await code(w.admin.cancelEvent(w.event.id, "  "))).toBe("VALIDATION_FAILED");
    expect(await code(w.harbor.cancelEvent(w.event.id, "Venue closed"))).toBe("FORBIDDEN_SCOPE");

    const cancelled = await w.admin.cancelEvent(w.event.id, "Venue closed");
    expect(cancelled.state).toBe("CANCELLED");
    for (const o of w.orders) expect((await w.api.getOrder(o.id)).state).toBe("CANCELLED");
    for (const b of [w.bartenderBooking, w.djBooking])
      expect((await w.api.listOrderBookings(b.orderId))[0]!.state).toBe("CANCELLED");
    const refunds = (await w.api.getWallet()).entries.filter((e) => e.kind === "REFUND");
    expect(refunds.map((e) => e.source.id).sort()).toEqual(w.orders.map((o) => o.id).sort());
    expect((await w.api.getItem(ITEM.sparkling)).available).toBe(roseBefore + 6);
    expect((await w.api.listEventRevisions(w.event.id)).find((r) => r.id === pending.id)!.state).toBe(
      "WITHDRAWN"
    );
    expect((await w.admin.listAudit()).some((e) => e.eventType === "event.cancelled")).toBe(true);
    expect(await code(w.admin.cancelEvent(w.event.id, "Again"))).toBe("INVALID_TRANSITION");
  });

  it("is refused, and changes nothing, while an order is already on its way", async () => {
    const w = await eventWorld();
    const rose = w.orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    await w.harbor.acceptOrder(rose.id);
    await w.harbor.startPreparing(rose.id);
    await w.harbor.markReady(rose.id);
    expect(await code(w.admin.cancelEvent(w.event.id, "Venue closed"))).toBe("INVALID_TRANSITION");
    expect((await w.api.getEvent(w.event.id)).state).toBe("CONFIRMED");
    expect((await w.api.listOrderBookings(w.djBooking.orderId))[0]!.state).toBe("CONFIRMED");
    expect((await w.api.getWallet()).entries.filter((e) => e.kind === "REFUND")).toHaveLength(0);
  });
});

describe("rule 2: reschedules and added hours reach existing bookings", () => {
  const dayLater = (iso: string) => new Date(Date.parse(iso) + 24 * 3_600_000).toISOString();

  it("a new date moves every booking; one the professional had confirmed goes back for confirmation", async () => {
    const w = await eventWorld();
    await w.bartender.acceptBooking(w.bartenderBooking.id);
    const when = dayLater(w.event.details.dateTime);
    expect((await revise(w, { ...w.event.details, dateTime: when })).state).toBe("APPLIED");
    const [bar] = await w.api.listOrderBookings(w.bartenderBooking.orderId);
    const [dj] = await w.api.listOrderBookings(w.djBooking.orderId);
    expect(bar).toMatchObject({ start: when, state: "PENDING_ACCEPTANCE" });
    expect(dj).toMatchObject({ start: when, state: "CONFIRMED" });
    expect(Date.parse(dj!.end) - Date.parse(dj!.start)).toBe(dj!.hours * 3_600_000);
    expect((await w.admin.listAudit()).filter((e) => e.eventType === "booking.rescheduled")).toHaveLength(2);
  });

  it("added hours lengthen the booked service and its order instead of opening a second booking", async () => {
    const w = await eventWorld();
    const before = await w.api.getOrder(w.bartenderBooking.orderId);
    await revise(w, hoursOf(w.event.details, ITEM.bartender, 6));
    const event = await w.api.getEvent(w.event.id);
    expect(event.orderIds).toEqual(w.event.orderIds);
    const after = await w.api.getOrder(before.id);
    expect(after.lines[0]!.quantity).toBe(6);
    expect(after.total.minorUnits).toBe(before.lines[0]!.unitPrice.minorUnits * 6);
    const [bar] = await w.api.listOrderBookings(before.id);
    expect(bar).toMatchObject({ hours: 6, state: "PENDING_ACCEPTANCE" });
    expect(Date.parse(bar!.end) - Date.parse(bar!.start)).toBe(6 * 3_600_000);
    const [listed] = await w.bartender.listBookings();
    expect(listed!.hours).toBe(6);
  });

  it("an automatic DJ stays confirmed with more hours when the calendar is free", async () => {
    const w = await eventWorld();
    await revise(w, hoursOf(w.event.details, ITEM.dj, 5));
    expect((await w.api.listOrderBookings(w.djBooking.orderId))[0]).toMatchObject({
      hours: 5,
      state: "CONFIRMED",
    });
  });

  it("a declined reconfirmation ends the accepted order with a refund", async () => {
    const w = await eventWorld();
    await w.bartender.acceptBooking(w.bartenderBooking.id);
    expect((await w.api.getOrder(w.bartenderBooking.orderId)).state).toBe("ACCEPTED");
    await revise(w, { ...w.event.details, dateTime: dayLater(w.event.details.dateTime) });
    await w.bartender.declineBooking(w.bartenderBooking.id, "Not free that day");
    expect((await w.api.getOrder(w.bartenderBooking.orderId)).state).toBe("CANCELLED");
    const refunds = (await w.api.getWallet()).entries.filter((e) => e.kind === "REFUND");
    expect(refunds.map((e) => e.source.id)).toEqual([w.bartenderBooking.orderId]);
  });

  it("an automatic booking that waited on a clash is confirmed, with its order, once moved to a free slot", async () => {
    clock = new Date("2026-11-05T20:00:00Z");
    const api = createMockApi({ now: () => clock });
    const admin = api.ops(ACTOR.orgAdmin);
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    const at = (await api.getEventDraft(d.id)).dateTime!;
    // Someone else books the DJ for the same evening first.
    await api.addToCart(ITEM.dj, 4);
    const cart = await api.getCart();
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "m55-dj-create"
    );
    await api.confirmCheckout(
      cs.id,
      { ...confirm, window: { kind: "SCHEDULED", start: at, timeZone: "America/Los_Angeles" } },
      "m55-dj-confirm"
    );
    await api.addEventDraftToCart(d.id);
    await checkoutAll(api, "m55-clash");
    const [event] = await api.listEvents();
    const djOrder = (await Promise.all(event!.orderIds.map((id) => api.listOrderBookings(id))))
      .flat()
      .find((b) => b.itemId === ITEM.dj)!.orderId;
    expect((await api.listOrderBookings(djOrder))[0]!.state).toBe("PENDING_ACCEPTANCE");
    expect((await api.getOrder(djOrder)).state).toBe("CREATED");

    const r = await api.proposeEventRevision(event!.id, {
      baseVersion: 1,
      details: { ...event!.details, dateTime: dayLater(at) },
      note: "",
    });
    await admin.decideEventRevision(r.id, true, "OK");
    expect((await api.listOrderBookings(djOrder))[0]!.state).toBe("CONFIRMED");
    expect((await api.getOrder(djOrder)).state).toBe("ACCEPTED");
  });

  it("a booking already under way can't be moved: the approval is refused as a whole", async () => {
    const w = await eventWorld();
    await w.dj.checkInBooking(w.djBooking.id);
    const r = await w.api.proposeEventRevision(w.event.id, {
      baseVersion: 1,
      details: { ...w.event.details, dateTime: dayLater(w.event.details.dateTime) },
      note: "",
    });
    expect(await code(w.admin.decideEventRevision(r.id, true, "OK"))).toBe("INVALID_TRANSITION");
    expect((await w.api.getEvent(w.event.id)).version).toBe(1);
    expect((await w.api.listEventRevisions(w.event.id))[0]!.state).toBe("REVIEWING");
  });
});

describe("rule 3: Event Company 1 and Coastal Sound DJ work their own orders", () => {
  it("each sees only its organization's work and can act on it", async () => {
    const w = await eventWorld();
    expect((await w.dj.me()).role).toBe("PROFESSIONAL");
    const djBookings = await w.dj.listBookings();
    expect(djBookings.map((b) => b.id)).toEqual([w.djBooking.id]);
    expect(await code(w.dj.acceptBooking(w.bartenderBooking.id))).toBe("FORBIDDEN_SCOPE");

    await w.api.addToCart(ITEM.barCart, 1);
    const done = await checkoutAll(w.api, "m55-cart");
    const cartOrder = done.orderIds[0]!;
    expect((await w.eventCo.listOrders()).map((o) => o.id)).toEqual([cartOrder]);
    expect((await w.eventCo.acceptOrder(cartOrder)).state).toBe("ACCEPTED");
    const rose = w.orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    expect(await code(w.eventCo.acceptOrder(rose.id))).toBe("FORBIDDEN_SCOPE");
  });
});
