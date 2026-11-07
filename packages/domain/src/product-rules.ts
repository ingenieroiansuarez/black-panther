import type { Booking, BookingState, DeliveryState, OrderState, Provider } from "@bp/contracts";
import { DomainError } from "./errors";
import { findBookingConflict } from "./ops";
import { isTerminal } from "./order";

type ConfirmationMode = Provider["confirmationMode"];

/*
 * The four product rules accepted on 2026-11-07 (ADR-027). Each is a pure plan: the engine and,
 * later, the API apply what it returns, so both backends follow the same rule.
 */

const HOUR = 3_600_000;

/** Bookings the professional has not started: they can still be moved, extended or cancelled. */
export const OPEN_BOOKING: readonly BookingState[] = ["REQUESTED", "PENDING_ACCEPTANCE", "CONFIRMED"];
/** Bookings already under way: an event can no longer be moved or cancelled around them. */
const STARTED_BOOKING: readonly BookingState[] = ["CHECKED_IN", "IN_PROGRESS"];
/** Order states from which a cancellation can still be honored (docs/05 order machine). */
const CANCELLABLE_ORDER: readonly OrderState[] = ["CREATED", "ACCEPTED", "PREPARING", "CANCEL_REQUESTED"];
/** Deliveries a driver has not collected yet. */
const UNCOLLECTED: readonly DeliveryState[] = ["CREATED", "UNASSIGNED", "ASSIGNED"];

export interface CancellationInput {
  orders: readonly { id: string; state: OrderState }[];
  bookings: readonly Pick<Booking, "orderId" | "state">[];
  deliveries: readonly { orderId: string; state: DeliveryState }[];
}

export interface CancellationPlan {
  /** Orders to cancel, with a refund. */
  cancel: string[];
  /** Orders already ended: nothing to do. */
  ended: string[];
}

/**
 * Rule 1: cancelling an event cancels every order of it that hasn't ended, with a refund, and
 * every booking of those orders. It is all or nothing: if one order is already on its way or a
 * professional has started, the event can't be cancelled and the blocking orders are named.
 */
export function planEventCancellation({ orders, bookings, deliveries }: CancellationInput): CancellationPlan {
  const cancel: string[] = [];
  const ended: string[] = [];
  const blocked: string[] = [];
  for (const o of orders) {
    if (isTerminal(o.state)) {
      ended.push(o.id);
      continue;
    }
    const started = bookings.some((b) => b.orderId === o.id && STARTED_BOOKING.includes(b.state));
    const collected = deliveries.some((d) => d.orderId === o.id && !UNCOLLECTED.includes(d.state));
    if (!CANCELLABLE_ORDER.includes(o.state) || started || collected) blocked.push(o.id);
    else cancel.push(o.id);
  }
  if (blocked.length)
    throw new DomainError(
      "INVALID_TRANSITION",
      "Some orders of this event are already on their way or under way",
      { orderIds: blocked, allowedActions: [] }
    );
  return { cancel, ended };
}

export interface BookingChange {
  start?: string;
  hours?: number;
}

export type BookingPlan = Pick<Booking, "start" | "end" | "hours" | "state">;

/**
 * Rule 2: a reschedule or added hours reach the booking. An open booking takes the new start and
 * length. It stays confirmed only when its provider confirms automatically and the new slot is
 * free; otherwise it goes back to the professional to confirm again. A booking already under way
 * can't be changed. Ended bookings are left alone (returns null).
 */
export function planBookingChange(
  b: Booking,
  change: BookingChange,
  mode: ConfirmationMode,
  all: readonly Booking[]
): BookingPlan | null {
  if (STARTED_BOOKING.includes(b.state))
    throw new DomainError("INVALID_TRANSITION", "A booking already under way can't be moved or extended", {
      bookingId: b.id,
      allowedActions: [],
    });
  if (!OPEN_BOOKING.includes(b.state)) return null;
  const hours = change.hours ?? b.hours;
  if (!Number.isInteger(hours) || hours < 1 || hours > 24)
    throw new DomainError("VALIDATION_FAILED", "A booking lasts from 1 to 24 hours", { bookingId: b.id });
  const start = change.start ?? b.start;
  const end = new Date(Date.parse(start) + hours * HOUR).toISOString();
  if (start === b.start && hours === b.hours) return { start, end, hours, state: b.state };
  const free = !findBookingConflict({ ...b, start, end, state: "CONFIRMED" }, all);
  return { start, end, hours, state: mode === "AUTO" && free ? "CONFIRMED" : "PENDING_ACCEPTANCE" };
}

/** Rule 4: how the customer sees a service order, from its bookings rather than delivery steps. */
export const BOOKING_PROGRESS: readonly BookingState[] = [
  "PENDING_ACCEPTANCE",
  "CONFIRMED",
  "CHECKED_IN",
  "IN_PROGRESS",
  "COMPLETED",
];

/**
 * The least advanced open booking speaks for the order: a service order is only as far along as
 * its slowest booking. With no open booking, the most recent outcome is shown.
 */
export function serviceStage(bookings: readonly Pick<Booking, "state">[]): BookingState | null {
  if (!bookings.length) return null;
  const rank = (s: BookingState) => {
    const i = BOOKING_PROGRESS.indexOf(s === "REQUESTED" ? "PENDING_ACCEPTANCE" : s);
    return i < 0 ? Number.POSITIVE_INFINITY : i;
  };
  const live = bookings.filter((b) => rank(b.state) !== Number.POSITIVE_INFINITY);
  const pick = (live.length ? live : bookings).reduce((x, y) => (rank(y.state) < rank(x.state) ? y : x));
  return pick.state === "REQUESTED" ? "PENDING_ACCEPTANCE" : pick.state;
}

/** Rule 4: the address the customer is asked for, by what the lines need. */
export function addressPurpose(kinds: readonly string[]): "DELIVERY" | "SERVICE" | "BOTH" {
  const service = kinds.some((k) => k === "SERVICE");
  const delivered = kinds.some((k) => k === "PRODUCT" || k === "RENTAL");
  return service && delivered ? "BOTH" : service ? "SERVICE" : "DELIVERY";
}

/** Rule 4: an order of services only is a booking for the customer, not a delivery. */
export const isServiceOnly = (lines: readonly { kind: string }[]) =>
  lines.length > 0 && lines.every((l) => l.kind === "SERVICE");

/** Rule 4: the i18n key for an order's state, in booking words when the order is services only. */
export const orderStatusKey = <S extends string>(o: {
  state: S;
  lines: readonly { kind: string }[];
}): `status.${S}` | `serviceStatus.${S}` =>
  isServiceOnly(o.lines) ? `serviceStatus.${o.state}` : `status.${o.state}`;
