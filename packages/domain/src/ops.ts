import type { Actor, Booking, BookingState, DeliveryState, Role } from "@bp/contracts";
import { DomainError } from "./errors";

/* ---------- Delivery (docs/05 "Delivery") ---------- */

export const DELIVERY_TRANSITIONS: Record<DeliveryState, readonly DeliveryState[]> = {
  CREATED: ["UNASSIGNED"],
  UNASSIGNED: ["ASSIGNED"],
  // A reassignment keeps the state ASSIGNED and appends to the assignment history instead.
  ASSIGNED: ["AT_PICKUP", "UNASSIGNED"],
  AT_PICKUP: ["PICKED_UP"],
  PICKED_UP: ["IN_TRANSIT"],
  IN_TRANSIT: ["AT_DROPOFF", "DELIVERY_FAILED"],
  AT_DROPOFF: ["DELIVERED", "DELIVERY_FAILED"],
  DELIVERED: [],
  DELIVERY_FAILED: ["RETURNING"],
  RETURNING: ["RETURNED"],
  RETURNED: [],
};

/** Happy path shown on delivery timelines. */
export const DELIVERY_PROGRESS: readonly DeliveryState[] = [
  "UNASSIGNED",
  "ASSIGNED",
  "AT_PICKUP",
  "PICKED_UP",
  "IN_TRANSIT",
  "AT_DROPOFF",
  "DELIVERED",
];

export function assertDeliveryTransition(from: DeliveryState, to: DeliveryState): void {
  if (!DELIVERY_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Delivery cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: DELIVERY_TRANSITIONS[from],
    });
  }
}

/* ---------- Booking (docs/05 "Booking") ---------- */

export const BOOKING_TRANSITIONS: Record<BookingState, readonly BookingState[]> = {
  // CANCELLED from the open states and CONFIRMED -> PENDING_ACCEPTANCE come from ADR-027: an event
  // cancellation cancels bookings still waiting, and a moved or longer booking is confirmed again.
  REQUESTED: ["CONFIRMED", "PENDING_ACCEPTANCE", "CANCELLED"],
  PENDING_ACCEPTANCE: ["CONFIRMED", "DECLINED", "EXPIRED", "CANCELLED"],
  CONFIRMED: ["CHECKED_IN", "CANCELLED", "PENDING_ACCEPTANCE"],
  CHECKED_IN: ["IN_PROGRESS"],
  IN_PROGRESS: ["COMPLETED", "DISPUTED"],
  COMPLETED: [],
  DECLINED: [],
  EXPIRED: [],
  CANCELLED: [],
  DISPUTED: [],
};

export function assertBookingTransition(from: BookingState, to: BookingState): void {
  if (!BOOKING_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Booking cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: BOOKING_TRANSITIONS[from],
    });
  }
}

/** States that hold the professional's calendar. */
const HOLDS_CALENDAR: readonly BookingState[] = ["CONFIRMED", "CHECKED_IN", "IN_PROGRESS"];

/** Overlapping confirmed work for the same provider (invariant 3: no double-booking). */
export function findBookingConflict(candidate: Booking, all: readonly Booking[]): Booking | undefined {
  const s = Date.parse(candidate.start);
  const e = Date.parse(candidate.end);
  return all.find(
    (b) =>
      b.id !== candidate.id &&
      b.providerId === candidate.providerId &&
      HOLDS_CALENDAR.includes(b.state) &&
      Date.parse(b.start) < e &&
      s < Date.parse(b.end)
  );
}

/* ---------- Authorization (docs/04 invariant 7, docs/12) ---------- */

export type OpsAction =
  | "order.read"
  | "order.accept"
  | "order.prepare"
  | "inventory.read"
  | "inventory.adjust"
  | "booking.read"
  | "booking.decide"
  | "booking.work"
  | "delivery.read"
  | "delivery.assign"
  | "delivery.work"
  | "driver.availability"
  | "audit.read"
  | "sim.control"
  | "substitution.propose"
  | "event.read"
  | "event.approve"
  | "event.operate"
  | "ticket.read"
  | "ticket.work"
  | "ticket.resolve"
  | "catalog.read"
  | "catalog.edit"
  | "catalog.moderate"
  | "directory.read";

export const ROLE_ACTIONS: Record<Role, readonly OpsAction[]> = {
  CUSTOMER: [],
  PARTNER_STAFF: [
    "order.read",
    "order.accept",
    "order.prepare",
    "inventory.read",
    "inventory.adjust",
    "delivery.read",
    "substitution.propose",
    "catalog.read",
    "catalog.edit",
    "event.read",
  ],
  PROFESSIONAL: [
    "order.read",
    "booking.read",
    "booking.decide",
    "booking.work",
    "catalog.read",
    "catalog.edit",
    "event.read",
  ],
  DRIVER: ["delivery.read", "delivery.work", "driver.availability"],
  DISPATCHER: ["order.read", "delivery.read", "delivery.assign", "booking.read", "audit.read"],
  SUPPORT_AGENT: [
    "directory.read",
    "order.read",
    "delivery.read",
    "booking.read",
    "audit.read",
    "event.read",
    "ticket.read",
    "ticket.work",
    "ticket.resolve",
  ],
  ORG_ADMIN: [
    "order.read",
    "delivery.read",
    "delivery.assign",
    "booking.read",
    "inventory.read",
    "audit.read",
    "sim.control",
    "event.read",
    "event.approve",
    "event.operate",
    "ticket.read",
    "ticket.work",
    "ticket.resolve",
    "catalog.read",
    "catalog.moderate",
    "directory.read",
  ],
};

/** Roles bound to one organization only see and act on that organization's resources. */
export const ORG_SCOPED: readonly Role[] = ["PARTNER_STAFF", "PROFESSIONAL"];

export const can = (actor: Actor, action: OpsAction) => ROLE_ACTIONS[actor.role].includes(action);

/**
 * Throws FORBIDDEN_SCOPE unless the actor's role allows `action` and, for organization-scoped
 * roles, the resource belongs to the actor's organization. Drivers are additionally limited to
 * deliveries assigned or offered to them by the caller.
 */
export function authorize(actor: Actor, action: OpsAction, resourceOrgId?: string | null): void {
  if (!can(actor, action)) {
    throw new DomainError("FORBIDDEN_SCOPE", `${actor.role} may not ${action}`, { action });
  }
  if (
    ORG_SCOPED.includes(actor.role) &&
    resourceOrgId !== undefined &&
    resourceOrgId !== actor.organizationId
  ) {
    throw new DomainError("FORBIDDEN_SCOPE", "Resource belongs to another organization", { action });
  }
}

/** Optimistic concurrency guard for commands carrying the version the client last saw. */
export function assertVersion(current: number, expected: number | undefined): void {
  if (expected !== undefined && expected !== current) {
    throw new DomainError("VERSION_CONFLICT", "This record changed since you loaded it", {
      expectedVersion: expected,
      currentVersion: current,
    });
  }
}
