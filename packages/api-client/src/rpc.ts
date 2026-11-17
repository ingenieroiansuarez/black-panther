import type { CustomerApi, MockApi, OpsApi } from "./types";

/**
 * The RPC surface simulator-api exposes over HTTP (ADR-019). These lists are the server's
 * allowlist and the HTTP client's method table; the type checks below fail the build if the
 * interfaces gain a method that is not listed here.
 */
export const CUSTOMER_METHODS = [
  "listProviders",
  "listCatalog",
  "getItem",
  "getCart",
  "addToCart",
  "updateCartLine",
  "removeCartLine",
  "listAddresses",
  "addAddress",
  "createCheckout",
  "getCheckout",
  "resolveCheckoutIssue",
  "confirmCheckout",
  "cancelCheckout",
  "listOrders",
  "getOrder",
  "requestOrderCancel",
  "saveEventDraft",
  "getEventDraft",
  "newEventDraft",
  "quoteEventDraft",
  "draftEventFromPrompt",
  "addEventDraftToCart",
  "listSubstitutions",
  "decideSubstitution",
  "listEvents",
  "getEvent",
  "listEventRevisions",
  "proposeEventRevision",
  "withdrawEventRevision",
  "rebaseEventRevision",
  "setEventTask",
  "listTickets",
  "getTicket",
  "openTicket",
  "replyTicket",
  "markTicketSolved",
  "closeTicket",
  "reopenTicket",
  "getWallet",
  "listNotifications",
  "markNotificationsRead",
  "getEventTimeline",
  "listEventMessages",
  "postEventMessage",
  "getOrderTracking",
  "listOrderBookings",
] as const satisfies readonly (keyof Omit<CustomerApi, "sim">)[];
export const CUSTOMER_SIM_METHODS = [
  "clock",
  "advanceOrders",
  "injectFault",
  "reset",
] as const satisfies readonly (keyof CustomerApi["sim"])[];

export const OPS_METHODS = [
  "me",
  "listOrders",
  "acceptOrder",
  "rejectOrder",
  "startPreparing",
  "markReady",
  "decideCancellation",
  "listInventory",
  "adjustInventory",
  "listBookings",
  "acceptBooking",
  "declineBooking",
  "checkInBooking",
  "startBooking",
  "completeBooking",
  "listDeliveries",
  "listDrivers",
  "offerDelivery",
  "myStatus",
  "setAvailability",
  "acceptOffer",
  "declineOffer",
  "arriveAtPickup",
  "confirmPickup",
  "departPickup",
  "arriveAtDropoff",
  "completeDelivery",
  "reportException",
  "startReturn",
  "confirmReturned",
  "listSubstitutions",
  "reportShortage",
  "listEvents",
  "listEventRevisions",
  "decideEventRevision",
  "advanceEvent",
  "cancelEvent",
  "listEventMessages",
  "postEventMessage",
  "listTickets",
  "getTicket",
  "assignTicket",
  "replyTicket",
  "resolveTicket",
  "listAudit",
  "listTeam",
  "listDirectory",
  "listListings",
  "updateListing",
  "listNotifications",
  "markNotificationsRead",
] as const satisfies readonly (keyof Omit<OpsApi, "sim">)[];
export const OPS_SIM_METHODS = [
  "clock",
  "advanceClock",
  "placeDemoOrder",
  "injectFault",
  "reset",
] as const satisfies readonly (keyof OpsApi["sim"])[];

type Missing<All, Listed> = Exclude<All, Listed>;
// Exhaustiveness: each alias must resolve to `never`.
const exhaustive = <T extends never>(): T | undefined => undefined;
exhaustive<Missing<keyof Omit<CustomerApi, "sim">, (typeof CUSTOMER_METHODS)[number]>>();
exhaustive<Missing<keyof CustomerApi["sim"], (typeof CUSTOMER_SIM_METHODS)[number]>>();
exhaustive<Missing<keyof Omit<OpsApi, "sim">, (typeof OPS_METHODS)[number]>>();
exhaustive<Missing<keyof OpsApi["sim"], (typeof OPS_SIM_METHODS)[number]>>();

export type RpcFacet = "customer" | "customer.sim" | "ops" | "ops.sim";

/** Queries that never change state, unless a pending fault is consumed by them. */
export const READ_METHODS: ReadonlySet<string> = new Set([
  "getWallet",
  "listNotifications",
  "getEventTimeline",
  "listEventMessages",
  "getOrderTracking",
  "listOrderBookings",
  "listSubstitutions",
  "listEvents",
  "getEvent",
  "listEventRevisions",
  "listTickets",
  "getTicket",
  "listProviders",
  "listCatalog",
  "getItem",
  "getCart",
  "listAddresses",
  "getCheckout",
  "listOrders",
  "getOrder",
  "getEventDraft",
  "quoteEventDraft",
  "me",
  "listInventory",
  "listBookings",
  "listDeliveries",
  "listDrivers",
  "myStatus",
  "listAudit",
  "clock",
  "listTeam",
  "listDirectory",
  "listListings",
]);

export const METHODS_BY_FACET: Record<RpcFacet, readonly string[]> = {
  customer: CUSTOMER_METHODS,
  "customer.sim": CUSTOMER_SIM_METHODS,
  ops: OPS_METHODS,
  "ops.sim": OPS_SIM_METHODS,
};

/** Sends one call to a simulator world; rejects with ApiError for domain errors. */
export type RpcTransport = (call: {
  actorId: string;
  facet: RpcFacet;
  method: string;
  args: unknown[];
}) => Promise<unknown>;

/**
 * Builds the full MockApi surface (customer facet + per-actor ops facets) over any transport.
 * Used by the HTTP client in @bp/simulator-sdk and by simulator-api's scenario runner, so
 * every path goes through the same allowlisted methods.
 */
export function buildApi(transport: RpcTransport, customerActorId: string): MockApi {
  const facet = <T>(actorId: string, f: RpcFacet): T =>
    Object.fromEntries(
      METHODS_BY_FACET[f].map((method) => [
        method,
        (...args: unknown[]) => transport({ actorId, facet: f, method, args }),
      ])
    ) as T;
  const ops = (actorId: string): OpsApi => ({
    ...facet<Omit<OpsApi, "sim">>(actorId, "ops"),
    sim: facet<OpsApi["sim"]>(actorId, "ops.sim"),
  });
  return {
    ...facet<Omit<CustomerApi, "sim">>(customerActorId, "customer"),
    sim: facet<CustomerApi["sim"]>(customerActorId, "customer.sim"),
    ops,
  };
}
