import type { Booking } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import {
  addressPurpose,
  isServiceOnly,
  orderStatusKey,
  BOOKING_TRANSITIONS,
  planBookingChange,
  planEventCancellation,
  serviceStage,
} from "./index";

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: "b1",
  orderId: "o1",
  providerId: "p1",
  itemId: "i1",
  title: "Bartender",
  hours: 2,
  start: "2030-01-01T18:00:00.000Z",
  end: "2030-01-01T20:00:00.000Z",
  state: "CONFIRMED",
  version: 2,
  createdAt: "2029-12-01T00:00:00.000Z",
  ...over,
});

const thrown = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as { code: string; details?: Record<string, unknown> };
  }
  throw new Error("expected a refusal");
};

describe("rule 1: event cancellation", () => {
  it("cancels every open order and skips the ones already ended", () => {
    const plan = planEventCancellation({
      orders: [
        { id: "a", state: "CREATED" },
        { id: "b", state: "PREPARING" },
        { id: "c", state: "FULFILLED" },
        { id: "d", state: "CANCEL_REQUESTED" },
      ],
      bookings: [{ orderId: "a", state: "CONFIRMED" }],
      deliveries: [{ orderId: "b", state: "UNASSIGNED" }],
    });
    expect(plan).toEqual({ cancel: ["a", "b", "d"], ended: ["c"] });
  });

  it("refuses, naming the orders, when one is on its way or a professional has started", () => {
    const e = thrown(() =>
      planEventCancellation({
        orders: [
          { id: "a", state: "ACCEPTED" },
          { id: "b", state: "FULFILLING" },
          { id: "c", state: "ACCEPTED" },
          { id: "d", state: "PREPARING" },
        ],
        bookings: [{ orderId: "c", state: "IN_PROGRESS" }],
        deliveries: [{ orderId: "d", state: "PICKED_UP" }],
      })
    );
    expect(e.code).toBe("INVALID_TRANSITION");
    expect(e.details?.orderIds).toEqual(["b", "c", "d"]);
  });

  it("lets a booking still waiting be cancelled", () => {
    expect(BOOKING_TRANSITIONS.PENDING_ACCEPTANCE).toContain("CANCELLED");
    expect(BOOKING_TRANSITIONS.REQUESTED).toContain("CANCELLED");
  });
});

describe("rule 2: reschedules and added hours reach bookings", () => {
  const later = "2030-01-02T18:00:00.000Z";

  it("moves a booking and keeps it confirmed when the provider confirms automatically", () => {
    expect(planBookingChange(booking(), { start: later }, "AUTO", [])).toEqual({
      start: later,
      end: "2030-01-02T20:00:00.000Z",
      hours: 2,
      state: "CONFIRMED",
    });
  });

  it("sends it back for confirmation when the professional confirms by hand", () => {
    expect(planBookingChange(booking(), { hours: 3 }, "MANUAL", [])?.state).toBe("PENDING_ACCEPTANCE");
    expect(BOOKING_TRANSITIONS.CONFIRMED).toContain("PENDING_ACCEPTANCE");
  });

  it("sends it back when the new slot clashes with other confirmed work", () => {
    const other = booking({ id: "b2", orderId: "o2", start: later, end: "2030-01-02T23:00:00.000Z" });
    const plan = planBookingChange(booking(), { start: later }, "AUTO", [booking(), other]);
    expect(plan?.state).toBe("PENDING_ACCEPTANCE");
  });

  it("extends the end with the hours", () => {
    expect(planBookingChange(booking(), { hours: 5 }, "AUTO", [])).toMatchObject({
      hours: 5,
      end: "2030-01-01T23:00:00.000Z",
    });
  });

  it("leaves ended bookings alone and refuses started ones", () => {
    expect(planBookingChange(booking({ state: "DECLINED" }), { start: later }, "AUTO", [])).toBeNull();
    expect(
      thrown(() => planBookingChange(booking({ state: "IN_PROGRESS" }), { start: later }, "AUTO", [])).code
    ).toBe("INVALID_TRANSITION");
    expect(thrown(() => planBookingChange(booking(), { hours: 0 }, "AUTO", [])).code).toBe(
      "VALIDATION_FAILED"
    );
  });

  it("changes nothing when nothing changes", () => {
    expect(planBookingChange(booking({ state: "PENDING_ACCEPTANCE" }), {}, "MANUAL", [])?.state).toBe(
      "PENDING_ACCEPTANCE"
    );
  });
});

describe("rule 4: a service order reads as a booking", () => {
  it("is as far along as its slowest open booking", () => {
    expect(serviceStage([])).toBeNull();
    expect(serviceStage([{ state: "REQUESTED" }])).toBe("PENDING_ACCEPTANCE");
    expect(serviceStage([{ state: "COMPLETED" }, { state: "CONFIRMED" }])).toBe("CONFIRMED");
    expect(serviceStage([{ state: "CANCELLED" }, { state: "IN_PROGRESS" }])).toBe("IN_PROGRESS");
    expect(serviceStage([{ state: "DECLINED" }])).toBe("DECLINED");
  });

  it("asks for a service address, a delivery address, or both", () => {
    expect(addressPurpose(["SERVICE"])).toBe("SERVICE");
    expect(addressPurpose(["PRODUCT", "RENTAL"])).toBe("DELIVERY");
    expect(addressPurpose(["SERVICE", "PRODUCT"])).toBe("BOTH");
  });

  it("names a service order's state in booking words", () => {
    const service = [{ kind: "SERVICE" }];
    expect(isServiceOnly([])).toBe(false);
    expect(orderStatusKey({ state: "FULFILLING", lines: service })).toBe("serviceStatus.FULFILLING");
    expect(orderStatusKey({ state: "FULFILLING", lines: [...service, { kind: "PRODUCT" }] })).toBe(
      "status.FULFILLING"
    );
  });
});
