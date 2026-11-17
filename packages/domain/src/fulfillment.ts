import type { BookingState, ItemKind, OrderState } from "@bp/contracts";
import { isTerminal } from "./order";

/** Orders with products or rentals go out with a driver; service-only orders don't (FLOW-001, FLOW-004). */
export const needsDelivery = (lines: readonly { kind: ItemKind }[]) =>
  lines.some((l) => l.kind === "PRODUCT" || l.kind === "RENTAL");

/** Policy flag: product orders need the simulated recipient check at drop-off; never a real ID capture. */
export const recipientCheckRequired = (lines: readonly { kind: ItemKind }[]) =>
  lines.some((l) => l.kind === "PRODUCT");

/**
 * Where an order goes once its bookings agree (docs/05 "Booking"; ADR-027). Returns the order states
 * to walk through (steps already passed are skipped by the caller), and whether the order's stock is
 * released first, or null when nothing changes.
 */
export function orderPathForBookings(
  state: OrderState,
  bookings: readonly BookingState[]
): { path: OrderState[]; releaseStock: boolean } | null {
  if (isTerminal(state)) return null;
  const all = (...st: BookingState[]) => bookings.every((b) => st.includes(b));
  const none = bookings.length > 0 && all("DECLINED", "EXPIRED", "CANCELLED");
  // A cancellation is pending: nothing moves the order forward until it is decided, but once no
  // booking is left to honor there is nothing to decide, and the customer gets their money back.
  if (state === "CANCEL_REQUESTED") return none ? { path: ["CANCELLED"], releaseStock: true } : null;
  if (all("DECLINED", "EXPIRED") && state === "CREATED") return { path: ["REJECTED"], releaseStock: false };
  // A booking sent back for confirmation after a change can be declined or expire once the order was
  // accepted: no service is left, so the order ends and the customer is refunded.
  if (none && state === "ACCEPTED") return { path: ["CANCEL_REQUESTED", "CANCELLED"], releaseStock: true };
  if (all("COMPLETED"))
    return { path: ["ACCEPTED", "PREPARING", "READY", "FULFILLING", "FULFILLED"], releaseStock: false };
  if (all("CHECKED_IN", "IN_PROGRESS", "COMPLETED"))
    return { path: ["ACCEPTED", "PREPARING", "READY", "FULFILLING"], releaseStock: false };
  if (all("CONFIRMED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED") && state === "CREATED")
    return { path: ["ACCEPTED"], releaseStock: false };
  return null;
}

/** Steps of `path` still ahead of `state`: callers may name the whole path from the start. */
export function remainingPath(state: OrderState, path: readonly OrderState[]): OrderState[] {
  const at = path.indexOf(state);
  return at >= 0 ? path.slice(at + 1) : [...path];
}

/** Ending states that refund the customer: payment is simulated, so the full total goes back. */
export const REFUNDED_ENDINGS: readonly OrderState[] = ["REJECTED", "CANCELLED", "FULFILLMENT_FAILED"];
