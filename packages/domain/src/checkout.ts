import type { Cart, CartLine, CheckoutIssue, CheckoutSession, CheckoutState } from "@bp/contracts";
import { cartTotal, groupByProvider } from "./cart";
import { DomainError } from "./errors";

/** Allowed checkout transitions from docs/05_STATE_MACHINES.md. */
export const CHECKOUT_TRANSITIONS: Record<CheckoutState, readonly CheckoutState[]> = {
  DRAFT: ["VALIDATING"],
  VALIDATING: ["AWAITING_PAYMENT", "REQUIRES_ACTION"],
  REQUIRES_ACTION: ["VALIDATING", "CANCELLED"],
  AWAITING_PAYMENT: ["PROCESSING", "CANCELLED", "FAILED"],
  PROCESSING: ["COMPLETED", "PARTIALLY_COMPLETED", "FAILED"],
  COMPLETED: [],
  PARTIALLY_COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};

export function assertCheckoutTransition(from: CheckoutState, to: CheckoutState): void {
  if (!CHECKOUT_TRANSITIONS[from].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Checkout cannot go from ${from} to ${to}`, {
      from,
      to,
      allowedActions: CHECKOUT_TRANSITIONS[from],
    });
  }
}

/** Looks up live availability for a catalog item; null = not unit-limited. */
export type AvailabilityLookup = (itemId: string) => number | null;

export function findIssues(lines: readonly CartLine[], available: AvailabilityLookup): CheckoutIssue[] {
  const issues: CheckoutIssue[] = [];
  for (const l of lines) {
    const a = available(l.itemId);
    if (a === null) continue;
    if (a === 0) issues.push({ lineId: l.id, code: "OUT_OF_STOCK", available: 0 });
    else if (a < l.quantity) issues.push({ lineId: l.id, code: "AVAILABILITY_CHANGED", available: a });
  }
  return issues;
}

/**
 * Creates and validates a checkout session for an explicit set of cart lines.
 * Never mutates the cart: issues are reported for the customer to resolve (no silent substitution).
 */
export function startCheckout(
  cart: Cart,
  selectedLineIds: readonly string[],
  mode: "COMBINED" | "PARTIAL",
  available: AvailabilityLookup,
  newId: () => string
): CheckoutSession {
  const unique = [...new Set(selectedLineIds)];
  if (unique.length === 0) throw new DomainError("VALIDATION_FAILED", "Select at least one line");
  const selected = unique.map((id) => {
    const line = cart.lines.find((l) => l.id === id);
    if (!line)
      throw new DomainError("RESOURCE_NOT_FOUND", "Selected line is not in the cart", { lineId: id });
    return line;
  });
  if (mode === "COMBINED" && selected.length !== cart.lines.length) {
    throw new DomainError(
      "VALIDATION_FAILED",
      "COMBINED checkout must include every cart line; use PARTIAL instead"
    );
  }
  const issues = findIssues(selected, available);
  const groups = [...groupByProvider(selected).entries()].map(([providerId, lines]) => ({
    providerId,
    lineIds: lines.map((l) => l.id),
    subtotal: cartTotal(lines),
  }));
  return {
    id: newId(),
    cartId: cart.id,
    mode,
    state: issues.length ? "REQUIRES_ACTION" : "AWAITING_PAYMENT",
    selectedLineIds: unique,
    retainedLineIds: cart.lines.filter((l) => !unique.includes(l.id)).map((l) => l.id),
    committedLineIds: [],
    groups,
    issues,
    total: cartTotal(selected),
    orderIds: [],
  };
}
