/**
 * The parity harness (docs/19_M6_PLAN.md, ADR-026 §4): one interface over the three backends the
 * product has, so the same script runs against each and their answers can be compared exactly.
 *
 * - memory: the in-process engine the apps used in M2-M3 (`createMockApi`)
 * - simulator: `apps/simulator-api` over HTTP through `@bp/simulator-sdk`
 * - api: this production API over HTTP, signed in with the development provider
 *
 * Each slice adds the methods of the domain it moves to the API.
 */
import type { AddressInfo } from "node:net";
import { createMockApi, type MockApi } from "@bp/api-client";
import { ACTOR } from "@bp/api-client";
import type {
  Actor,
  Booking,
  Cart,
  CatalogItem,
  CatalogListing,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  ItemKind,
  Order,
  Provider,
  Wallet,
} from "@bp/contracts";
import { createSimServer } from "@bp/simulator-api/server";
import { createHttpApi } from "@bp/simulator-sdk";
import { afterAll } from "vitest";
import { client, demoDatabase, startApi } from "../testing";

/** A call's outcome: its data, or the stable error code. Messages and correlation ids are not compared. */
export type Outcome<T> = { ok: T } | { error: string };

export interface Backend {
  name: string;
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
}

const settle = async <T>(p: Promise<T>): Promise<Outcome<T>> => {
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
    providers: () => settle(api.listProviders()),
    catalog: (kinds) => settle(api.listCatalog(kinds)),
    item: (id) => settle(api.getItem(id)),
    listings: (actorId) => settle(api.ops(actorId).listListings()),
    updateListing: (actorId, itemId, patch, version) =>
      settle(api.ops(actorId).updateListing(itemId, patch, version)),
    directory: (actorId) => settle(api.ops(actorId).listDirectory()),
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

export async function apiBackend(): Promise<Backend> {
  const http = client((await startApi(await demoDatabase())).base);
  const tokens = new Map<string, string>();
  const tokenFor = async (actorId: string) => {
    if (!tokens.has(actorId)) tokens.set(actorId, await http.signIn(actorId));
    return tokens.get(actorId)!;
  };
  const outcome = async <T>(
    r: Promise<{ body: { data?: unknown; error?: { code: string } } }>
  ): Promise<Outcome<T>> => {
    const { body } = await r;
    return body.error ? { error: body.error.code } : { ok: body.data as T };
  };
  const asCustomer = async () => ({ token: await tokenFor(ACTOR.customerA) });
  return {
    name: "api",
    providers: () => outcome(http.call("GET", "/providers")),
    catalog: (kinds) => outcome(http.call("GET", `/catalog/items${kinds ? `?kind=${kinds.join(",")}` : ""}`)),
    item: (id) => outcome(http.call("GET", `/catalog/items/${id}`)),
    listings: async (actorId) =>
      outcome(http.call("GET", "/partner/catalog", { token: await tokenFor(actorId) })),
    updateListing: async (actorId, itemId, patch, version) =>
      outcome(
        http.call("PATCH", `/partner/catalog/${itemId}`, {
          token: await tokenFor(actorId),
          headers: { "if-match": String(version) },
          body: patch,
        })
      ),
    directory: async (actorId) =>
      outcome(http.call("GET", "/admin/directory", { token: await tokenFor(actorId) })),
    cart: async () => outcome(http.call("GET", "/cart", await asCustomer())),
    addToCart: async (itemId, quantity) =>
      outcome(http.call("POST", "/cart/lines", { ...(await asCustomer()), body: { itemId, quantity } })),
    updateCartLine: async (lineId, patch) =>
      outcome(http.call("PATCH", `/cart/lines/${lineId}`, { ...(await asCustomer()), body: patch })),
    removeCartLine: async (lineId) =>
      outcome(http.call("DELETE", `/cart/lines/${lineId}`, await asCustomer())),
    createCheckout: async (req, key) =>
      outcome(
        http.call("POST", "/checkout/sessions", {
          ...(await asCustomer()),
          headers: { "idempotency-key": key },
          body: req,
        })
      ),
    resolveIssue: async (id, lineId, action) =>
      outcome(
        http.call("POST", `/checkout/sessions/${id}/issues/${lineId}`, {
          ...(await asCustomer()),
          body: { action },
        })
      ),
    confirmCheckout: async (id, req, key) =>
      outcome(
        http.call("POST", `/checkout/sessions/${id}/confirm`, {
          ...(await asCustomer()),
          headers: { "idempotency-key": key },
          body: req,
        })
      ),
    cancelCheckout: async (id) =>
      outcome(http.call("POST", `/checkout/sessions/${id}/cancel`, await asCustomer())),
    orders: async () => outcome(http.call("GET", "/orders", await asCustomer())),
    order: async (id) => outcome(http.call("GET", `/orders/${id}`, await asCustomer())),
    orderBookings: async (id) => outcome(http.call("GET", `/orders/${id}/bookings`, await asCustomer())),
    requestCancel: async (id) =>
      outcome(http.call("POST", `/orders/${id}/cancel-requests`, await asCustomer())),
    wallet: async () => outcome(http.call("GET", "/wallet", await asCustomer())),
    providerOrders: async (actorId) =>
      outcome(http.call("GET", "/partner/orders", { token: await tokenFor(actorId) })),
    decideCancellation: async (actorId, id, approve, version) =>
      outcome(
        http.call("POST", `/partner/orders/${id}/cancellation`, {
          token: await tokenFor(actorId),
          ...(version !== undefined ? { headers: { "if-match": String(version) } } : {}),
          body: { approve },
        })
      ),
  };
}
