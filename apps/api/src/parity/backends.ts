/**
 * The parity harness (docs/19_M6_PLAN.md, ADR-026 §4): one interface over the three backends the
 * product has, so the same script runs against each and their answers can be compared exactly.
 *
 * - memory: the in-process engine the apps used in M2-M3 (`createMockApi`)
 * - simulator: `apps/simulator-api` over HTTP through `@bp/simulator-sdk`
 * - api: this production API over HTTP through `createRestApi`, signed in with the development provider
 *
 * Each slice adds the methods of the domain it moves to the API.
 */
import type { AddressInfo } from "node:net";
import { createMockApi, createRestApi, type EventQuote, type MockApi, type OpsApi } from "@bp/api-client";
import { ACTOR } from "@bp/api-client";
import type {
  Actor,
  Booking,
  Cart,
  CatalogItem,
  EventDetails,
  EventDraft,
  EventMessage,
  EventRecord,
  EventRevision,
  CatalogListing,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  ItemKind,
  Order,
  OrderTracking,
  Provider,
  Substitution,
  SupportTicket,
  NotificationFeed,
  TimelineEntry,
  Wallet,
} from "@bp/contracts";
import { createSimServer } from "@bp/simulator-api/server";
import { createHttpApi } from "@bp/simulator-sdk";
import { afterAll } from "vitest";
import { demoDatabase, startApi } from "../testing";

/** The OpsApi methods M6.4 moves to the API. */
export type FulfillmentOp =
  | "listOrders"
  | "acceptOrder"
  | "rejectOrder"
  | "startPreparing"
  | "markReady"
  | "listInventory"
  | "adjustInventory"
  | "listBookings"
  | "acceptBooking"
  | "declineBooking"
  | "checkInBooking"
  | "startBooking"
  | "completeBooking"
  | "listDeliveries"
  | "listDrivers"
  | "offerDelivery"
  | "myStatus"
  | "setAvailability"
  | "acceptOffer"
  | "declineOffer"
  | "arriveAtPickup"
  | "confirmPickup"
  | "departPickup"
  | "arriveAtDropoff"
  | "completeDelivery"
  | "reportException"
  | "startReturn"
  | "confirmReturned"
  | "listSubstitutions"
  | "reportShortage"
  // M6.5a: the events team and providers.
  | "listEvents"
  | "listEventMessages"
  | "postEventMessage"
  | "advanceEvent"
  | "cancelEvent"
  // M6.5b: revisions.
  | "listEventRevisions"
  | "decideEventRevision"
  // M6.5c1: support.
  | "listTickets"
  | "getTicket"
  | "assignTicket"
  | "replyTicket"
  | "resolveTicket"
  // M6.5c3: notifications.
  | "listNotifications"
  | "markNotificationsRead";

/** A call's outcome: its data, or the stable error code. Messages and correlation ids are not compared. */
export type Outcome<T> = { ok: T } | { error: string };

export interface Backend {
  name: string;
  /** The whole client surface, for scripts that call it directly (M6.6a). */
  api: MockApi;
  providers(): Promise<Outcome<Provider[]>>;
  catalog(kinds?: ItemKind[]): Promise<Outcome<CatalogItem[]>>;
  item(id: string): Promise<Outcome<CatalogItem>>;
  listings(actorId: string): Promise<Outcome<CatalogListing[]>>;
  updateListing(
    actorId: string,
    itemId: string,
    patch: { priceMinor?: number; active?: boolean },
    version: number
  ): Promise<Outcome<CatalogListing>>;
  directory(actorId: string): Promise<Outcome<{ actors: Actor[]; providers: Provider[] }>>;

  /** M6.4: one fulfillment command or query as `actorId`, by its OpsApi name. */
  ops<K extends FulfillmentOp>(
    actorId: string,
    op: K,
    ...args: Parameters<OpsApi[K]>
  ): Promise<Outcome<unknown>>;

  /* M6.3: Customer A's cart, checkout, orders and wallet, and the provider's cancellation decision. */
  cart(): Promise<Outcome<Cart>>;
  addToCart(itemId: string, quantity?: number): Promise<Outcome<Cart>>;
  updateCartLine(lineId: string, patch: { quantity?: number; selected?: boolean }): Promise<Outcome<Cart>>;
  removeCartLine(lineId: string): Promise<Outcome<Cart>>;
  createCheckout(req: CreateCheckoutSession, key: string): Promise<Outcome<CheckoutSession>>;
  resolveIssue(
    id: string,
    lineId: string,
    action: "ACCEPT_AVAILABLE" | "REMOVE"
  ): Promise<Outcome<CheckoutSession>>;
  confirmCheckout(id: string, req: ConfirmCheckout, key: string): Promise<Outcome<CheckoutSession>>;
  cancelCheckout(id: string): Promise<Outcome<CheckoutSession>>;
  orders(): Promise<Outcome<Order[]>>;
  order(id: string): Promise<Outcome<Order>>;
  orderBookings(id: string): Promise<Outcome<Booking[]>>;
  requestCancel(id: string): Promise<Outcome<Order>>;
  wallet(): Promise<Outcome<Wallet>>;
  providerOrders(actorId: string): Promise<Outcome<Order[]>>;
  decideCancellation(
    actorId: string,
    id: string,
    approve: boolean,
    version?: number
  ): Promise<Outcome<Order>>;

  /* M6.4b: Customer A's substitutions and delivery tracking. */
  substitutions(): Promise<Outcome<Substitution[]>>;
  decideSubstitution(id: string, approve: boolean, version?: number): Promise<Outcome<Substitution>>;
  tracking(orderId: string): Promise<Outcome<OrderTracking>>;

  /* M6.5a: Customer A's event drafts and events. */
  newDraft(packageId?: string): Promise<Outcome<EventDraft>>;
  draftFromPrompt(prompt: string): Promise<Outcome<EventDraft>>;
  saveDraft(draft: EventDraft): Promise<Outcome<EventDraft>>;
  draft(id: string): Promise<Outcome<EventDraft>>;
  quote(id: string): Promise<Outcome<EventQuote>>;
  draftToCart(id: string): Promise<Outcome<Cart>>;
  events(): Promise<Outcome<EventRecord[]>>;
  event(id: string): Promise<Outcome<EventRecord>>;
  setTask(eventId: string, taskId: string, done: boolean): Promise<Outcome<EventRecord>>;
  messages(eventId: string): Promise<Outcome<EventMessage[]>>;
  postMessage(eventId: string, body: string): Promise<Outcome<EventMessage>>;

  /* M6.5b: Customer A's event revisions. */
  revisions(eventId: string): Promise<Outcome<EventRevision[]>>;
  propose(
    eventId: string,
    baseVersion: number,
    details: unknown,
    note: string
  ): Promise<Outcome<EventRevision>>;
  withdraw(id: string): Promise<Outcome<EventRevision>>;
  rebase(id: string): Promise<Outcome<EventRevision>>;

  /* M6.5c1: Customer A's support tickets. */
  tickets(): Promise<Outcome<SupportTicket[]>>;
  ticket(id: string): Promise<Outcome<SupportTicket>>;
  openTicket(orderId: string | null, message: string): Promise<Outcome<SupportTicket>>;
  replyTicket(id: string, message: string): Promise<Outcome<SupportTicket>>;
  ticketSolved(id: string): Promise<Outcome<SupportTicket>>;
  closeTicket(id: string): Promise<Outcome<SupportTicket>>;
  reopenTicket(id: string, message: string): Promise<Outcome<SupportTicket>>;

  /* M6.5c3: Customer A's notifications and an event's timeline. */
  notifications(): Promise<Outcome<NotificationFeed>>;
  markRead(upToSequence: number): Promise<Outcome<NotificationFeed>>;
  timeline(eventId: string): Promise<Outcome<TimelineEntry[]>>;
}

export const settle = async <T>(p: Promise<T>): Promise<Outcome<T>> => {
  try {
    return { ok: await p };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (!code) throw e;
    return { error: code };
  }
};

/** memory and simulator share the MockApi interface. */
function overMockApi(name: string, api: MockApi): Backend {
  return {
    name,
    api,
    providers: () => settle(api.listProviders()),
    catalog: (kinds) => settle(api.listCatalog(kinds)),
    item: (id) => settle(api.getItem(id)),
    listings: (actorId) => settle(api.ops(actorId).listListings()),
    updateListing: (actorId, itemId, patch, version) =>
      settle(api.ops(actorId).updateListing(itemId, patch, version)),
    directory: (actorId) => settle(api.ops(actorId).listDirectory()),
    ops: (actorId, op, ...args) =>
      settle((api.ops(actorId)[op] as (...a: unknown[]) => Promise<unknown>)(...args)),
    cart: () => settle(api.getCart()),
    addToCart: (itemId, quantity) => settle(api.addToCart(itemId, quantity)),
    updateCartLine: (lineId, patch) => settle(api.updateCartLine(lineId, patch)),
    removeCartLine: (lineId) => settle(api.removeCartLine(lineId)),
    createCheckout: (req, key) => settle(api.createCheckout(req, key)),
    resolveIssue: (id, lineId, action) => settle(api.resolveCheckoutIssue(id, lineId, action)),
    confirmCheckout: (id, req, key) => settle(api.confirmCheckout(id, req, key)),
    cancelCheckout: (id) => settle(api.cancelCheckout(id)),
    orders: () => settle(api.listOrders()),
    order: (id) => settle(api.getOrder(id)),
    orderBookings: (id) => settle(api.listOrderBookings(id)),
    requestCancel: (id) => settle(api.requestOrderCancel(id)),
    wallet: () => settle(api.getWallet()),
    providerOrders: (actorId) => settle(api.ops(actorId).listOrders()),
    decideCancellation: (actorId, id, approve, version) =>
      settle(api.ops(actorId).decideCancellation(id, approve, version)),
    substitutions: () => settle(api.listSubstitutions()),
    decideSubstitution: (id, approve, version) => settle(api.decideSubstitution(id, approve, version)),
    tracking: (orderId) => settle(api.getOrderTracking(orderId)),
    newDraft: (packageId) => settle(api.newEventDraft(packageId ? { packageId } : {})),
    draftFromPrompt: (prompt) => settle(api.draftEventFromPrompt(prompt, "en")),
    saveDraft: (draft) => settle(api.saveEventDraft(draft)),
    draft: (id) => settle(api.getEventDraft(id)),
    quote: (id) => settle(api.quoteEventDraft(id)),
    draftToCart: (id) => settle(api.addEventDraftToCart(id)),
    events: () => settle(api.listEvents()),
    event: (id) => settle(api.getEvent(id)),
    setTask: (eventId, taskId, done) => settle(api.setEventTask(eventId, taskId, done)),
    messages: (eventId) => settle(api.listEventMessages(eventId)),
    postMessage: (eventId, body) => settle(api.postEventMessage(eventId, body)),
    revisions: (eventId) => settle(api.listEventRevisions(eventId)),
    propose: (eventId, baseVersion, details, note) =>
      settle(api.proposeEventRevision(eventId, { baseVersion, details: details as EventDetails, note })),
    withdraw: (id) => settle(api.withdrawEventRevision(id)),
    rebase: (id) => settle(api.rebaseEventRevision(id)),
    tickets: () => settle(api.listTickets()),
    ticket: (id) => settle(api.getTicket(id)),
    openTicket: (orderId, message) => settle(api.openTicket({ orderId, message })),
    replyTicket: (id, message) => settle(api.replyTicket(id, message)),
    ticketSolved: (id) => settle(api.markTicketSolved(id)),
    closeTicket: (id) => settle(api.closeTicket(id)),
    reopenTicket: (id, message) => settle(api.reopenTicket(id, message)),
    notifications: () => settle(api.listNotifications()),
    markRead: (n) => settle(api.markNotificationsRead(n)),
    timeline: (id) => settle(api.getEventTimeline(id)),
  };
}

export function memoryBackend(): Backend {
  return overMockApi("memory", createMockApi());
}

export async function simulatorBackend(): Promise<Backend> {
  const sim = createSimServer();
  await new Promise<void>((r) => sim.server.listen(0, "127.0.0.1", r));
  afterAll(() => {
    sim.server.closeAllConnections();
    sim.server.close();
    sim.store.close();
  });
  const baseUrl = `http://127.0.0.1:${(sim.server.address() as AddressInfo).port}`;
  return overMockApi("simulator", createHttpApi({ baseUrl }));
}

/** The production API through the apps' own REST client (M6.6a), signed in with the development provider. */
export async function apiBackend(): Promise<Backend> {
  const { base } = await startApi(await demoDatabase(), { simulation: true });
  // The origin, as apps configure it; the client adds /v1.
  const origin = base.replace(/\/v1$/, "");
  return overMockApi("api", createRestApi({ baseUrl: origin, customerActorId: ACTOR.customerA }));
}

/**
 * M6.5c3: every feed a script's actors see, for comparing across backends. Sequences are each
 * backend's own journal positions, so they are left out; order, types, links and read state stay.
 */
const UUID_IN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const short = (id: string) => id.slice(-6).toUpperCase();

/** Orders named by provider sort by name; any other record keeps its journal order. */
const byOrderName = (x: { aggregateId: string }, y: { aggregateId: string }) =>
  x.aggregateId.startsWith("order@") && y.aggregateId.startsWith("order@")
    ? x.aggregateId.localeCompare(y.aggregateId)
    : 0;

type Item = Omit<NotificationFeed["items"][number], "sequence">;

/**
 * Links and short codes carry record ids, which differ per backend: the id in a link moves to its own
 * field (where normalize() can match it), and a short code says whose id it shortens. Orders are named
 * by their provider, and entries one command journals together (same type, in a row) are put in that
 * name's order: a backend may cancel an event's orders in any order.
 */
function comparable(items: Item[], providerOf: Map<string, string>) {
  const name = (id: string) => (providerOf.has(id) ? `order@${providerOf.get(id)}` : id);
  const out = items.map((n) => {
    const hrefId = n.href.match(UUID_IN)?.[0];
    const params = Object.fromEntries(
      Object.entries(n.params).map(([k, v]) => [
        k,
        v === short(n.aggregateId)
          ? "<short aggregate>"
          : hrefId && v === short(hrefId)
            ? "<short link>"
            : /^[0-9A-F]{6}$/.test(v)
              ? "<short other>"
              : v,
      ])
    );
    return {
      ...n,
      aggregateId: name(n.aggregateId),
      href: n.href.replace(UUID_IN, ":id"),
      ...(hrefId ? { hrefId: name(hrefId) } : {}),
      params,
    };
  });
  for (let i = 0; i < out.length;) {
    let j = i + 1;
    while (j < out.length && out[j]!.type === out[i]!.type) j++;
    const run = out.slice(i, j).sort(byOrderName);
    out.splice(i, run.length, ...run);
    i = j;
  }
  return out;
}

/**
 * M6.5c3: every feed a script's actors see, for comparing across backends. Sequences are each
 * backend's own journal positions, so they are left out; order, types, links and read state stay.
 */
export async function feeds(b: Backend, actors: readonly string[]) {
  const orders = await b.orders();
  const providerOf = new Map("error" in orders ? [] : orders.ok.map((o) => [o.id, o.providerId] as const));
  const strip = (o: Outcome<unknown>) => {
    if ("error" in o) return o;
    const f = o.ok as NotificationFeed;
    return {
      ok: {
        unread: f.unread,
        items: comparable(
          f.items.map(({ sequence: _, ...rest }) => rest),
          providerOf
        ),
      },
    };
  };
  const out: Record<string, unknown> = { customer: strip(await b.notifications()) };
  for (const a of actors) out[a] = strip(await b.ops(a, "listNotifications"));
  return out;
}

/** An event's timeline without the backend's own sequences, orders named as in feeds(). */
export async function timelineOf(b: Backend, eventId: string) {
  const o = await b.timeline(eventId);
  if ("error" in o) return o;
  const orders = await b.orders();
  const providerOf = new Map("error" in orders ? [] : orders.ok.map((x) => [x.id, x.providerId] as const));
  const name = (id: string) => (providerOf.has(id) ? `order@${providerOf.get(id)}` : id);
  const out = o.ok.map(({ sequence: _, ...rest }) => ({ ...rest, aggregateId: name(rest.aggregateId) }));
  for (let i = 0; i < out.length;) {
    let j = i + 1;
    while (j < out.length && out[j]!.type === out[i]!.type) j++;
    out.splice(i, j - i, ...out.slice(i, j).sort(byOrderName));
    i = j;
  }
  return { ok: out };
}
