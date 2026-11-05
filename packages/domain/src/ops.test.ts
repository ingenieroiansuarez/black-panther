import type { Actor, Booking } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import { isDomainError } from "./errors";
import {
  assertDeliveryTransition,
  assertVersion,
  authorize,
  BOOKING_TRANSITIONS,
  DELIVERY_TRANSITIONS,
  findBookingConflict,
} from "./ops";

const codeOf = (fn: () => void) => {
  try {
    fn();
    return "OK";
  } catch (e) {
    return isDomainError(e) ? e.code : "THROWN";
  }
};

const partner: Actor = { id: "a", name: "P", role: "PARTNER_STAFF", organizationId: "org-1" };
const driver: Actor = { id: "d", name: "D", role: "DRIVER", organizationId: null };

const booking = (
  id: string,
  start: string,
  hours: number,
  state: Booking["state"] = "CONFIRMED"
): Booking => ({
  id,
  orderId: "o",
  providerId: "p",
  itemId: "i",
  title: "t",
  hours,
  start,
  end: new Date(Date.parse(start) + hours * 3_600_000).toISOString(),
  state,
  version: 1,
  createdAt: start,
});

describe("ops domain rules", () => {
  it("terminal delivery and booking states have no exits", () => {
    for (const s of ["DELIVERED", "RETURNED"] as const) expect(DELIVERY_TRANSITIONS[s]).toEqual([]);
    for (const s of ["COMPLETED", "DECLINED", "EXPIRED", "CANCELLED"] as const)
      expect(BOOKING_TRANSITIONS[s]).toEqual([]);
  });

  it("rejects skipping delivery steps with allowed actions", () => {
    expect(codeOf(() => assertDeliveryTransition("ASSIGNED", "DELIVERED"))).toBe("INVALID_TRANSITION");
    expect(codeOf(() => assertDeliveryTransition("AT_DROPOFF", "DELIVERED"))).toBe("OK");
  });

  it("authorizes by role and organization", () => {
    expect(codeOf(() => authorize(partner, "order.accept", "org-1"))).toBe("OK");
    expect(codeOf(() => authorize(partner, "order.accept", "org-2"))).toBe("FORBIDDEN_SCOPE");
    expect(codeOf(() => authorize(partner, "delivery.assign"))).toBe("FORBIDDEN_SCOPE");
    expect(codeOf(() => authorize(driver, "delivery.work", "org-2"))).toBe("OK");
  });

  it("detects overlapping confirmed bookings only", () => {
    const a = booking("a", "2026-11-06T02:00:00Z", 4);
    const overlapping = booking("b", "2026-11-06T05:00:00Z", 2, "PENDING_ACCEPTANCE");
    const after = booking("c", "2026-11-06T06:00:00Z", 2, "PENDING_ACCEPTANCE");
    expect(findBookingConflict(overlapping, [a])?.id).toBe("a");
    expect(findBookingConflict(after, [a])).toBeUndefined();
    expect(findBookingConflict(overlapping, [{ ...a, state: "DECLINED" }])).toBeUndefined();
  });

  it("flags stale versions", () => {
    expect(codeOf(() => assertVersion(3, 2))).toBe("VERSION_CONFLICT");
    expect(codeOf(() => assertVersion(3, undefined))).toBe("OK");
  });
});
