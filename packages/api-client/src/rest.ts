import type { ErrorCode } from "@bp/contracts";
import { ApiError, type CustomerApi, type MockApi, type OpsApi } from "./types";

/**
 * HTTP client for the production API (apps/api, contracts/openapi.yaml) behind the same `CustomerApi`
 * and per-actor `OpsApi` the screens already use (docs/19_M6_PLAN.md M6.6). Every method is one REST
 * call: the route tables below are checked against the interfaces, so a new method fails the build
 * until it has a route. Who acts is a signed-in session per actor, supplied by `sessions`.
 */

interface Route {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  /** Sent as If-Match: the version the caller last saw. */
  version?: number | undefined;
  /** Sent as Idempotency-Key. */
  key?: string;
  /** Reshapes the response's data into what the interface returns. */
  pick?: (data: unknown) => unknown;
}

const get = (path: string, pick?: Route["pick"]): Route => ({
  method: "GET",
  path,
  ...(pick ? { pick } : {}),
});
const post = (path: string, body: unknown = {}, version?: number): Route => ({
  method: "POST",
  path,
  body,
  version,
});
const enc = encodeURIComponent;

type Routes<T> = {
  [K in keyof T]-?: T[K] extends (...a: infer A) => Promise<unknown> ? (...a: A) => Route : never;
};

const CUSTOMER_ROUTES: Routes<Omit<CustomerApi, "sim">> = {
  listProviders: () => get("/providers"),
  listCatalog: (kinds) => get(`/catalog/items${kinds?.length ? `?kind=${kinds.join(",")}` : ""}`),
  getItem: (id) => get(`/catalog/items/${enc(id)}`),
  getCart: () => get("/cart"),
  addToCart: (itemId, quantity) => post("/cart/lines", { itemId, quantity }),
  updateCartLine: (lineId, patch) => ({ method: "PATCH", path: `/cart/lines/${enc(lineId)}`, body: patch }),
  removeCartLine: (lineId) => ({ method: "DELETE", path: `/cart/lines/${enc(lineId)}` }),
  listAddresses: () => get("/addresses"),
  addAddress: (address) => post("/addresses", address),
  createCheckout: (req, key) => ({ ...post("/checkout/sessions", req), key }),
  getCheckout: (id) => get(`/checkout/sessions/${enc(id)}`),
  resolveCheckoutIssue: (id, lineId, action) =>
    post(`/checkout/sessions/${enc(id)}/issues/${enc(lineId)}`, { action }),
  confirmCheckout: (id, req, key) => ({ ...post(`/checkout/sessions/${enc(id)}/confirm`, req), key }),
  cancelCheckout: (id) => post(`/checkout/sessions/${enc(id)}/cancel`),
  listOrders: () => get("/orders"),
  getOrder: (id) => get(`/orders/${enc(id)}`),
  requestOrderCancel: (id) => post(`/orders/${enc(id)}/cancel-requests`),
  saveEventDraft: (draft) => ({ method: "PUT", path: `/event-drafts/${enc(draft.id)}`, body: draft }),
  getEventDraft: (id) => get(`/event-drafts/${enc(id)}`),
  newEventDraft: (input) => post("/event-drafts", input ?? {}),
  quoteEventDraft: (id) => get(`/event-drafts/${enc(id)}/quote`),
  draftEventFromPrompt: (prompt, locale) => post("/event-drafts/from-prompt", { prompt, locale }),
  addEventDraftToCart: (id) => post(`/event-drafts/${enc(id)}/cart`),
  listSubstitutions: () => get("/substitutions"),
  decideSubstitution: (id, approve, v) => post(`/substitutions/${enc(id)}/decision`, { approve }, v),
  listEvents: () => get("/events"),
  getEvent: (id) => get(`/events/${enc(id)}`),
  listEventRevisions: (eventId) => get(`/events/${enc(eventId)}/revisions`),
  proposeEventRevision: (eventId, input) => post(`/events/${enc(eventId)}/revisions`, input),
  withdrawEventRevision: (id) => post(`/event-revisions/${enc(id)}/withdraw`),
  rebaseEventRevision: (id) => post(`/event-revisions/${enc(id)}/rebase`),
  setEventTask: (eventId, taskId, done) => ({
    method: "PUT",
    path: `/events/${enc(eventId)}/tasks/${enc(taskId)}`,
    body: { done },
  }),
  getWallet: () => get("/wallet"),
  listNotifications: () => get("/notifications"),
  markNotificationsRead: (upToSequence) => post("/notifications/read", { upToSequence }),
  getEventTimeline: (eventId) => get(`/events/${enc(eventId)}/timeline`),
  listEventMessages: (eventId) => get(`/events/${enc(eventId)}/messages`),
  postEventMessage: (eventId, body) => post(`/events/${enc(eventId)}/messages`, { body }),
  getOrderTracking: (orderId) => get(`/orders/${enc(orderId)}/tracking`),
  listOrderBookings: (orderId) => get(`/orders/${enc(orderId)}/bookings`),
  listTickets: () => get("/tickets"),
  getTicket: (id) => get(`/tickets/${enc(id)}`),
  openTicket: (input) => post("/tickets", input),
  replyTicket: (id, message) => post(`/tickets/${enc(id)}/messages`, { message }),
  markTicketSolved: (id) => post(`/tickets/${enc(id)}/solved`),
  closeTicket: (id) => post(`/tickets/${enc(id)}/close`),
  reopenTicket: (id, message) => post(`/tickets/${enc(id)}/reopen`, { message }),
};

const OPS_ROUTES: Routes<Omit<OpsApi, "sim">> = {
  me: () => get("/me", (d) => (d as { actor: unknown }).actor),
  listOrders: () => get("/partner/orders"),
  acceptOrder: (id, v) => post(`/partner/orders/${enc(id)}/accept`, {}, v),
  rejectOrder: (id, reason, v) => post(`/partner/orders/${enc(id)}/reject`, { reason }, v),
  startPreparing: (id, v) => post(`/partner/orders/${enc(id)}/preparing`, {}, v),
  markReady: (id, v) => post(`/partner/orders/${enc(id)}/ready`, {}, v),
  decideCancellation: (id, approve, v) => post(`/partner/orders/${enc(id)}/cancellation`, { approve }, v),
  listInventory: () => get("/partner/inventory"),
  adjustInventory: (itemId, onHand, v) => ({
    method: "PATCH",
    path: `/partner/inventory/${enc(itemId)}`,
    body: { onHand },
    version: v,
  }),
  listBookings: () => get("/partner/bookings"),
  acceptBooking: (id, v) => post(`/partner/bookings/${enc(id)}/accept`, {}, v),
  declineBooking: (id, reason, v) => post(`/partner/bookings/${enc(id)}/decline`, { reason }, v),
  checkInBooking: (id, v) => post(`/partner/bookings/${enc(id)}/check-in`, {}, v),
  startBooking: (id, v) => post(`/partner/bookings/${enc(id)}/start`, {}, v),
  completeBooking: (id, v) => post(`/partner/bookings/${enc(id)}/complete`, {}, v),
  listDeliveries: () => get("/deliveries"),
  listDrivers: () => get("/dispatch/drivers"),
  offerDelivery: (id, driverId, v) => post(`/deliveries/${enc(id)}/offers`, { driverId }, v),
  myStatus: () => get("/driver/status"),
  setAvailability: (online) => ({ method: "PUT", path: "/driver/availability", body: { online } }),
  acceptOffer: (id, v) => post(`/deliveries/${enc(id)}/offer/accept`, {}, v),
  declineOffer: (id, v) => post(`/deliveries/${enc(id)}/offer/decline`, {}, v),
  arriveAtPickup: (id, v) => post(`/deliveries/${enc(id)}/arrive-pickup`, {}, v),
  confirmPickup: (id, note, v) => post(`/deliveries/${enc(id)}/pickup`, { note }, v),
  departPickup: (id, v) => post(`/deliveries/${enc(id)}/depart`, {}, v),
  arriveAtDropoff: (id, v) => post(`/deliveries/${enc(id)}/arrive-dropoff`, {}, v),
  completeDelivery: (id, verification, note, v) =>
    post(`/deliveries/${enc(id)}/complete`, { verification, note }, v),
  reportException: (id, reason, v) => post(`/deliveries/${enc(id)}/exception`, { reason }, v),
  startReturn: (id, v) => post(`/deliveries/${enc(id)}/return`, {}, v),
  confirmReturned: (id, v) => post(`/deliveries/${enc(id)}/returned`, {}, v),
  listSubstitutions: () => get("/partner/substitutions"),
  reportShortage: (orderId, itemId, reason, v) =>
    post(`/partner/orders/${enc(orderId)}/shortages`, { itemId, reason }, v),
  listEvents: () => get("/partner/events"),
  listEventRevisions: () => get("/partner/event-revisions"),
  decideEventRevision: (id, approve, note) =>
    post(`/partner/event-revisions/${enc(id)}/decision`, { approve, note }),
  advanceEvent: (id, to) => post(`/partner/events/${enc(id)}/advance`, { to }),
  cancelEvent: (id, reason) => post(`/partner/events/${enc(id)}/cancel`, { reason }),
  listEventMessages: (id) => get(`/partner/events/${enc(id)}/messages`),
  postEventMessage: (id, body) => post(`/partner/events/${enc(id)}/messages`, { body }),
  listTickets: () => get("/support/tickets"),
  getTicket: (id) => get(`/support/tickets/${enc(id)}`),
  assignTicket: (id, v) => post(`/support/tickets/${enc(id)}/assign`, {}, v),
  replyTicket: (id, message, waitForCustomer, v) =>
    post(`/support/tickets/${enc(id)}/messages`, { message, waitForCustomer }, v),
  resolveTicket: (id, resolution, v) => post(`/support/tickets/${enc(id)}/resolve`, resolution, v),
  listTeam: () => get("/partner/team"),
  listDirectory: () => get("/admin/directory"),
  listListings: () => get("/partner/catalog"),
  updateListing: (itemId, patch, v) => ({
    method: "PATCH",
    path: `/partner/catalog/${enc(itemId)}`,
    body: patch,
    version: v,
  }),
  listNotifications: () => get("/notifications"),
  markNotificationsRead: (upToSequence) => post("/notifications/read", { upToSequence }),
  listAudit: (limit) => get(`/admin/audit${limit !== undefined ? `?limit=${limit}` : ""}`),
};

const OPS_SIM_ROUTES: Routes<OpsApi["sim"]> = {
  clock: () => get("/sim/clock"),
  advanceClock: (minutes) => post("/sim/clock/advance", { minutes }),
  placeDemoOrder: (kind) => post("/sim/demo-orders", { kind }),
  injectFault: (kind) => post("/sim/faults", { kind }),
  reset: () => post("/sim/reset"),
};

/** Where sessions come from: one bearer token per actor, and a way to drop one that stopped working. */
export interface SessionSource {
  token(actorId: string): Promise<string>;
  forget(actorId: string): void;
}

export interface RestApiOptions {
  /** The API origin, e.g. http://localhost:4200 (`/v1` is added), or its `/v1` root. */
  baseUrl: string;
  /** Actor the customer facet acts as. */
  customerActorId: string;
  /** Defaults to the development provider (`devSessions`), which the API refuses in production. */
  sessions?: SessionSource;
  /** The shared demo access code for the default `devSessions`, when the API asks for one (ADR-030). */
  accessCode?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

type Envelope = {
  data?: unknown;
  error?: { code: ErrorCode; message: string; correlationId: string; details?: Record<string, unknown> };
};

const failed = (message: string, code: ErrorCode = "DEPENDENCY_UNAVAILABLE") =>
  new ApiError(code, message, "client");

/** The API serves every route under /v1: an origin gets it added, a URL that has it is kept. */
export const apiRoot = (baseUrl: string) => {
  const b = baseUrl.replace(/\/+$/, "");
  return /\/v1$/.test(b) ? b : `${b}/v1`;
};

/** One request with a timeout; network failures and non-JSON answers become ApiErrors. */
async function send(
  f: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ status: number; body: Envelope }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await f(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    if (!text) return { status: res.status, body: {} };
    try {
      return { status: res.status, body: JSON.parse(text) as Envelope };
    } catch {
      throw failed(`The API answered ${res.status} without JSON`);
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    // The request may have reached the server and committed before the answer was lost: say so,
    // rather than promising nothing changed. Keyed commands and reads are retried by the caller.
    throw failed("No answer from the API. Your change may or may not have been saved; refresh to check.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Development sign-in (the API's `dev` provider): names a seeded user, with no secret. It stands in
 * for the demo actor switcher; a real provider replaces it with its own SessionSource.
 */
export function devSessions(opts: {
  baseUrl: string;
  /** The shared demo access code, when the API asks for one (ADR-030). */
  accessCode?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): SessionSource {
  const base = apiRoot(opts.baseUrl);
  const f = opts.fetch ?? fetch.bind(globalThis);
  const tokens = new Map<string, Promise<string>>();
  return {
    token(actorId) {
      let t = tokens.get(actorId);
      if (!t) {
        t = send(
          f,
          `${base}/auth/session`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              provider: "dev",
              userId: actorId,
              ...(opts.accessCode ? { accessCode: opts.accessCode } : {}),
            }),
          },
          opts.timeoutMs ?? 10_000
        ).then(({ body }) => {
          const token = (body.data as { token?: string } | undefined)?.token;
          if (token) return token;
          const e = body.error;
          throw new ApiError(
            e?.code ?? "AUTH_REQUIRED",
            e?.message ?? "Sign-in failed",
            e?.correlationId ?? "client"
          );
        });
        // A failed sign-in is not remembered, so the next call tries again.
        t.catch(() => tokens.delete(actorId));
        tokens.set(actorId, t);
      }
      return t;
    },
    forget: (actorId) => void tokens.delete(actorId),
  };
}

/** The whole MockApi surface over the production API. */
export function createRestApi(opts: RestApiOptions): MockApi {
  const base = apiRoot(opts.baseUrl);
  const f = opts.fetch ?? fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const sessions =
    opts.sessions ??
    devSessions({
      baseUrl: base,
      fetch: f,
      timeoutMs,
      ...(opts.accessCode ? { accessCode: opts.accessCode } : {}),
    });

  const call = async (actorId: string, r: Route, retried = false): Promise<unknown> => {
    const headers: Record<string, string> = {
      authorization: `Bearer ${await sessions.token(actorId)}`,
    };
    if (r.body !== undefined) headers["content-type"] = "application/json";
    if (r.version !== undefined) headers["if-match"] = String(r.version);
    if (r.key) headers["idempotency-key"] = r.key;
    const init: RequestInit = {
      method: r.method,
      headers,
      ...(r.body !== undefined ? { body: JSON.stringify(r.body) } : {}),
    };
    let res: Awaited<ReturnType<typeof send>>;
    try {
      res = await send(f, `${base}${r.path}`, init, timeoutMs);
    } catch (e) {
      // A read, or a command carrying an Idempotency-Key, is safe to send once more: the server
      // answers a repeated key with the first result, so a lost response never doubles a commitment.
      if (!retried && (r.method === "GET" || r.key)) return call(actorId, r, true);
      throw e;
    }
    const { status, body } = res;
    if (body.error) {
      // An expired or revoked session: sign in again once, then let the error through.
      if (status === 401 && !retried) {
        sessions.forget(actorId);
        return call(actorId, r, true);
      }
      throw new ApiError(body.error.code, body.error.message, body.error.correlationId, body.error.details);
    }
    if (status >= 400) throw failed(`The API answered ${status}`);
    return r.pick ? r.pick(body.data) : body.data;
  };

  const facet = <T>(actorId: string, routes: Record<string, (...a: never[]) => Route>): T =>
    Object.fromEntries(
      Object.entries(routes).map(([name, route]) => [
        name,
        (...args: unknown[]) => call(actorId, (route as (...a: unknown[]) => Route)(...args)),
      ])
    ) as T;

  const ops = (actorId: string): OpsApi => ({
    ...facet<Omit<OpsApi, "sim">>(actorId, OPS_ROUTES),
    sim: {
      ...facet<OpsApi["sim"]>(actorId, OPS_SIM_ROUTES),
      // Returns nothing, as the interface says.
      injectFault: async (kind) => void (await call(actorId, OPS_SIM_ROUTES.injectFault(kind))),
      reset: async () => void (await call(actorId, OPS_SIM_ROUTES.reset())),
    },
  });
  const customer = opts.customerActorId;
  // In a shared world the simulation belongs to roles with sim.control (docs/12, docs/17), as on the
  // simulator: a customer reads the clock and nothing else. The ops facet drives it.
  const notCustomers = async (): Promise<never> => {
    throw new ApiError("FORBIDDEN_SCOPE", "Simulation control only", "client");
  };
  return {
    ...facet<Omit<CustomerApi, "sim">>(customer, CUSTOMER_ROUTES),
    sim: {
      clock: () => call(customer, get("/sim/clock")) as ReturnType<CustomerApi["sim"]["clock"]>,
      advanceOrders: notCustomers,
      injectFault: notCustomers,
      reset: notCustomers,
    },
    ops,
  };
}
