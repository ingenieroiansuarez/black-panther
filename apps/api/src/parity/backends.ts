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
import type { CatalogItem, CatalogListing, ItemKind, Provider, Actor } from "@bp/contracts";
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
  };
}
