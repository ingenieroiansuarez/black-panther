import type {
  CatalogItem,
  DeliveryState,
  EventDetails,
  EventState,
  OrderState,
  RevisionImpact,
  RevisionState,
  SubstitutionState,
  TicketCategory,
  TicketState,
} from "@bp/contracts";
import { DomainError } from "./errors";
import { quoteEvent } from "./events";

/* ---------- Substitution (docs/05 "Substitution", REQ-SUB-01) ---------- */

export const SUBSTITUTION_TRANSITIONS: Record<SubstitutionState, readonly SubstitutionState[]> = {
  DETECTED: ["PROPOSED"],
  PROPOSED: ["AWAITING_APPROVAL"],
  AWAITING_APPROVAL: ["APPROVED", "REJECTED", "EXPIRED"],
  APPROVED: [],
  REJECTED: [],
  EXPIRED: [],
};

export function assertSubstitutionTransition(from: SubstitutionState, to: SubstitutionState): void {
  if (!SUBSTITUTION_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Substitution cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: SUBSTITUTION_TRANSITIONS[from],
    });
  }
}

/** A store can report a short item only before the order is handed over (docs/05 "Substitution"). */
export const SHORTAGE_ORDER_STATES: readonly OrderState[] = ["CREATED", "ACCEPTED", "PREPARING"];

/** Orders that ended: nothing on them changes any more, so a pending proposal is retired with them. */
export const CLOSED_ORDER_STATES: readonly OrderState[] = [
  "REJECTED",
  "CANCELLED",
  "FULFILLED",
  "FULFILLMENT_FAILED",
];

/** Customer tracking (docs/05 "Delivery"): how far along the route, simulated from the delivery state. */
const DELIVERY_PROGRESS: Record<DeliveryState, number> = {
  CREATED: 0.05,
  UNASSIGNED: 0.05,
  ASSIGNED: 0.15,
  AT_PICKUP: 0.3,
  PICKED_UP: 0.45,
  IN_TRANSIT: 0.65,
  AT_DROPOFF: 0.9,
  DELIVERED: 1,
  DELIVERY_FAILED: 0.9,
  RETURNING: 0.5,
  RETURNED: 0,
};

/** 0..1 along the route; an order with no delivery is either done (1) or not started (0). */
export const trackingProgress = (deliveryState: DeliveryState | null, orderState: OrderState): number =>
  deliveryState ? DELIVERY_PROGRESS[deliveryState] : orderState === "FULFILLED" ? 1 : 0;

/** How long a customer has to answer before the proposal expires and the item is removed. */
export const SUBSTITUTION_TTL_MINUTES = 30;

export interface SubstituteSuggestion {
  item: CatalogItem | null;
  /** i18n keys: why this item, or why none. */
  rationale: string[];
}

/**
 * Panther AI substitution stand-in: deterministic, explainable ranking. Only curated similar items
 * from the same provider, of the same kind and with enough live stock qualify; an unrelated product
 * is never offered just because it is in stock. Ties go to the curated order, then the closest price.
 * It only proposes; nothing changes until the customer approves (REQ-SUB-01).
 */
export function suggestSubstitute(
  original: CatalogItem,
  quantity: number,
  catalog: readonly CatalogItem[],
  similar: Readonly<Record<string, readonly string[]>>
): SubstituteSuggestion {
  const curated = similar[original.id] ?? [];
  const candidates = catalog.filter(
    (c) =>
      curated.includes(c.id) &&
      c.providerId === original.providerId &&
      c.kind === original.kind &&
      c.available !== null &&
      c.available >= quantity
  );
  if (!candidates.length)
    return { item: null, rationale: [curated.length ? "sub.why.noneInStock" : "sub.why.noneSimilar"] };
  const best = [...candidates].sort(
    (a, b) =>
      curated.indexOf(a.id) - curated.indexOf(b.id) ||
      Math.abs(a.price.minorUnits - original.price.minorUnits) -
        Math.abs(b.price.minorUnits - original.price.minorUnits)
  )[0]!;
  return {
    item: best,
    rationale: [
      "sub.why.similar",
      "sub.why.sameProvider",
      "sub.why.inStock",
      best.price.minorUnits > original.price.minorUnits ? "sub.why.pricier" : "sub.why.notPricier",
    ],
  };
}

/* ---------- Event workspace and revisions (docs/05 "Event", FLOW-006) ---------- */

export const EVENT_TRANSITIONS: Record<EventState, readonly EventState[]> = {
  DRAFT: ["QUOTED", "CANCELLED"],
  QUOTED: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PREPARING", "ON_HOLD", "CANCELLED"],
  PREPARING: ["LIVE", "ON_HOLD", "CANCELLED"],
  LIVE: ["COMPLETED"],
  ON_HOLD: ["CONFIRMED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function assertEventTransition(from: EventState, to: EventState): void {
  if (!EVENT_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Event cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: EVENT_TRANSITIONS[from],
    });
  }
}

/** Events accept revisions while they are still running, including LIVE (docs/05). */
export const acceptsRevisions = (s: EventState) => ["CONFIRMED", "PREPARING", "LIVE", "ON_HOLD"].includes(s);

/** A completed or cancelled event takes no more purchases: its remaining draft lines can't be checked out. */
export const isEventClosed = (s: EventState) => s === "COMPLETED" || s === "CANCELLED";

export const REVISION_TRANSITIONS: Record<RevisionState, readonly RevisionState[]> = {
  PROPOSED: ["REVIEWING"],
  REVIEWING: ["APPROVED", "REJECTED", "WITHDRAWN", "CONFLICT"],
  APPROVED: ["APPLIED"],
  APPLIED: [],
  REJECTED: [],
  WITHDRAWN: [],
  CONFLICT: [],
};

export function assertRevisionTransition(from: RevisionState, to: RevisionState): void {
  if (!REVISION_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Revision cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: REVISION_TRANSITIONS[from],
    });
  }
}

/** Standard planning checklist for a confirmed event (i18n keys). */
export const EVENT_TASK_KEYS = [
  "event.task.venueAccess",
  "event.task.guestList",
  "event.task.menu",
  "event.task.dayOfContact",
] as const;

const sameItems = (a: EventDetails["items"], b: EventDetails["items"]) =>
  JSON.stringify([...a].sort((x, y) => (x.referenceId < y.referenceId ? -1 : 1))) ===
  JSON.stringify([...b].sort((x, y) => (x.referenceId < y.referenceId ? -1 : 1)));

/**
 * Impact analysis for a proposed revision (FLOW-006): quote before and after, what changed and
 * which providers' lines are affected. Pure, so approvers and the organizer see the same numbers.
 */
export function revisionImpact(
  current: EventDetails,
  proposed: EventDetails,
  catalog: (id: string) => CatalogItem | undefined
): RevisionImpact {
  const before = quoteEvent(current.items, catalog);
  const after = quoteEvent(proposed.items, catalog);
  if (after.unknown.length)
    throw new DomainError("VALIDATION_FAILED", "Revision references unknown catalog items", {
      unknown: after.unknown,
    });
  const qty = (items: EventDetails["items"], id: string) =>
    items.filter((i) => i.referenceId === id).reduce((n, i) => n + i.quantity, 0);
  const ids = new Set([...current.items, ...proposed.items].map((i) => i.referenceId));
  const affected = new Set<string>();
  for (const id of ids)
    if (qty(current.items, id) !== qty(proposed.items, id)) {
      const p = catalog(id)?.providerId;
      if (p) affected.add(p);
    }
  return {
    quoteBefore: before.total,
    quoteAfter: after.total,
    guestDelta: proposed.guestCount - current.guestCount,
    durationDelta: proposed.durationHours - current.durationHours,
    timeChanged: proposed.dateTime !== current.dateTime,
    venueChanged: proposed.venue !== current.venue,
    itemsChanged: !sameItems(current.items, proposed.items),
    affectedProviderIds: [...affected].sort(),
  };
}

/* ---------- Support (docs/05 "Support", FLOW-007) ---------- */

export const TICKET_TRANSITIONS: Record<TicketState, readonly TicketState[]> = {
  OPEN: ["TRIAGED"],
  TRIAGED: ["ASSIGNED", "RESOLVED"],
  ASSIGNED: ["WAITING_CUSTOMER", "WAITING_PROVIDER", "RESOLVED"],
  WAITING_CUSTOMER: ["ASSIGNED", "RESOLVED"],
  WAITING_PROVIDER: ["ASSIGNED", "RESOLVED"],
  RESOLVED: ["CLOSED", "REOPENED"],
  REOPENED: ["ASSIGNED"],
  CLOSED: [],
};

export function assertTicketTransition(from: TicketState, to: TicketState): void {
  if (!TICKET_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Ticket cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: TICKET_TRANSITIONS[from],
    });
  }
}

const RULES: Array<[TicketCategory, RegExp]> = [
  ["MISSING_ITEM", /\b(missing|didn'?t (get|receive)|not (in|included)|falta|no lleg[oó])\b/i],
  ["DAMAGED", /\b(broken|damaged|leak(ing|ed)?|cracked|roto|dañad[oa])\b/i],
  ["BOOKING", /\b(bartender|mixologist|dj|booking|reserva)\b/i],
  ["ORDER_STATUS", /\b(where|late|status|eta|when|track|dónde|tarde)\b/i],
];

/**
 * Panther AI support triage stand-in: deterministic keyword rules. It can share status itself,
 * but anything that moves money or re-sends goods needs a person (FLOW-007).
 */
export function triageSupportMessage(message: string): {
  category: TicketCategory;
  suggestion: "SHARE_STATUS" | "HUMAN_REVIEW";
  requiresHuman: boolean;
} {
  const category = RULES.find(([, re]) => re.test(message))?.[0] ?? "OTHER";
  const self = category === "ORDER_STATUS";
  return { category, suggestion: self ? "SHARE_STATUS" : "HUMAN_REVIEW", requiresHuman: !self };
}

/** Highest credit a support agent may issue: the order total (authorized limit, docs/12). */
export function assertCreditWithinOrder(amountMinor: number, orderTotalMinor: number): void {
  if (!Number.isInteger(amountMinor) || amountMinor < 1)
    throw new DomainError("VALIDATION_FAILED", "Credit must be a positive whole number of cents");
  if (amountMinor > orderTotalMinor)
    throw new DomainError("FORBIDDEN_SCOPE", "Credit above the order total needs a supervisor", {
      limit: orderTotalMinor,
    });
}
