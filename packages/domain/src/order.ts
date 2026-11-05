import type { Order, OrderState, OrderTransition } from "@bp/contracts";
import { DomainError } from "./errors";

/** Order lifecycle from docs/05_STATE_MACHINES.md. */
export const ORDER_TRANSITIONS: Record<OrderState, readonly OrderState[]> = {
  CREATED: ["ACCEPTED", "REJECTED", "CANCEL_REQUESTED"],
  ACCEPTED: ["PREPARING", "CANCEL_REQUESTED"],
  PREPARING: ["READY", "CANCEL_REQUESTED"],
  READY: ["FULFILLING"],
  FULFILLING: ["FULFILLED", "FULFILLMENT_FAILED"],
  FULFILLED: [],
  REJECTED: [],
  CANCEL_REQUESTED: ["CANCELLED", "CANCEL_DENIED"],
  CANCEL_DENIED: ["PREPARING"],
  CANCELLED: [],
  FULFILLMENT_FAILED: [],
};

/** Happy-path order the simulator advances through. */
export const ORDER_PROGRESS: readonly OrderState[] = [
  "CREATED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "FULFILLING",
  "FULFILLED",
];

export const isTerminal = (s: OrderState) => ORDER_TRANSITIONS[s].length === 0;

export function transitionOrder(
  order: Order,
  to: OrderState,
  actor: OrderTransition["actor"],
  at: string
): Order {
  if (!ORDER_TRANSITIONS[order.state].includes(to)) {
    throw new DomainError("INVALID_TRANSITION", `Order cannot go from ${order.state} to ${to}`, {
      from: order.state,
      to,
      allowedActions: ORDER_TRANSITIONS[order.state],
    });
  }
  return {
    ...order,
    state: to,
    version: order.version + 1,
    history: [...order.history, { state: to, at, actor }],
  };
}

/** Customer may request cancellation only before the order is ready (state-gated actions, REQ-ORD-01). */
export const canRequestCancel = (s: OrderState) => ORDER_TRANSITIONS[s].includes("CANCEL_REQUESTED");

/** Next simulated step for a non-terminal order, or null when nothing advances automatically. */
export function nextSimulatedState(s: OrderState): OrderState | null {
  if (s === "CANCEL_REQUESTED") return "CANCELLED";
  const i = ORDER_PROGRESS.indexOf(s);
  return i >= 0 && i < ORDER_PROGRESS.length - 1 ? (ORDER_PROGRESS[i + 1] ?? null) : null;
}
