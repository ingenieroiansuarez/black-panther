import { describe, expect, it } from "vitest";
import { needsDelivery, orderPathForBookings, recipientCheckRequired, remainingPath } from "./fulfillment";

describe("fulfillment rules", () => {
  it("only products and rentals go out with a driver; only products need the recipient check", () => {
    expect(needsDelivery([{ kind: "SERVICE" }])).toBe(false);
    expect(needsDelivery([{ kind: "SERVICE" }, { kind: "RENTAL" }])).toBe(true);
    expect(recipientCheckRequired([{ kind: "RENTAL" }])).toBe(false);
    expect(recipientCheckRequired([{ kind: "PRODUCT" }])).toBe(true);
  });

  it("an order follows its bookings once they all agree", () => {
    expect(orderPathForBookings("CREATED", ["CONFIRMED"])).toEqual({
      path: ["ACCEPTED"],
      releaseStock: false,
    });
    expect(orderPathForBookings("CREATED", ["CONFIRMED", "PENDING_ACCEPTANCE"])).toBeNull();
    expect(orderPathForBookings("CREATED", ["DECLINED"])).toEqual({
      path: ["REJECTED"],
      releaseStock: false,
    });
    expect(orderPathForBookings("ACCEPTED", ["IN_PROGRESS"])?.path.at(-1)).toBe("FULFILLING");
    expect(orderPathForBookings("FULFILLING", ["COMPLETED"])?.path.at(-1)).toBe("FULFILLED");
    expect(orderPathForBookings("ACCEPTED", ["DECLINED"])).toEqual({
      path: ["CANCEL_REQUESTED", "CANCELLED"],
      releaseStock: true,
    });
  });

  it("a pending cancellation holds the order until no booking is left", () => {
    expect(orderPathForBookings("CANCEL_REQUESTED", ["IN_PROGRESS"])).toBeNull();
    expect(orderPathForBookings("CANCEL_REQUESTED", ["CANCELLED"])).toEqual({
      path: ["CANCELLED"],
      releaseStock: true,
    });
    expect(orderPathForBookings("FULFILLED", ["COMPLETED"])).toBeNull();
  });

  it("steps already passed are skipped", () => {
    expect(remainingPath("PREPARING", ["ACCEPTED", "PREPARING", "READY"])).toEqual(["READY"]);
    expect(remainingPath("CREATED", ["ACCEPTED"])).toEqual(["ACCEPTED"]);
  });
});
