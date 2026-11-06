import type { AddressInfo } from "node:net";
import { ACTOR, ITEM, isApiError, stepOtherActors } from "@bp/api-client";
import { createSimServer } from "@bp/simulator-api/server";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpApi, resolveSimUrl } from "./index";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

async function sim() {
  const s = createSimServer();
  await new Promise<void>((r) => s.server.listen(0, r));
  cleanup.push(() => {
    s.server.closeAllConnections();
    s.server.close();
    s.store.close();
  });
  return `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
}

describe("simulator-sdk HTTP client", () => {
  it("two clients (two apps) share one world through the same MockApi interface", async () => {
    const url = await sim();
    const customerApp = createHttpApi({ baseUrl: url });
    const partnerApp = createHttpApi({ baseUrl: url });
    await customerApp.addToCart(ITEM.sparkling, 2);
    expect((await partnerApp.getCart()).lines).toHaveLength(1);

    // The storyboard driver works unchanged over HTTP.
    await partnerApp.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    for (let i = 0; i < 20; i++) if (!(await stepOtherActors(partnerApp, []))) break;
    expect((await customerApp.listOrders()).every((o) => o.state === "FULFILLED")).toBe(true);
  });

  it("errors come back as ApiError with the server's code", async () => {
    const url = await sim();
    const api = createHttpApi({ baseUrl: url });
    const e = await api
      .ops(ACTOR.partnerHarbor)
      .listAudit()
      .catch((x: unknown) => x);
    expect(isApiError(e) && e.code).toBe("FORBIDDEN_SCOPE");
    const down = createHttpApi({ baseUrl: "http://127.0.0.1:1", timeoutMs: 500 });
    const e2 = await down.getCart().catch((x: unknown) => x);
    expect(isApiError(e2) && e2.code).toBe("DEPENDENCY_UNAVAILABLE");
  });

  it("a lost response is retried with the same key and never doubles the commitment", async () => {
    const url = await sim();
    let calls = 0;
    // First attempt reaches the server but the response is "lost"; the retry gets the stored result.
    const flaky: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (
        String(input).endsWith("/v1/rpc") &&
        JSON.parse(String(init?.body)).method === "addToCart" &&
        calls++ === 0
      ) {
        throw new TypeError("network lost");
      }
      return res;
    };
    const api = createHttpApi({ baseUrl: url, fetch: flaky });
    await api.addToCart(ITEM.sparkling, 1);
    expect(calls).toBe(2);
    expect((await api.getCart()).lines[0]!.quantity).toBe(1);
  });

  it("a connection lost while reading the body is retried with the same key", async () => {
    const url = await sim();
    let calls = 0;
    // Headers arrive and the server has committed, but the body never finishes.
    const cut: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (
        String(input).endsWith("/v1/rpc") &&
        JSON.parse(String(init?.body)).method === "addToCart" &&
        calls++ === 0
      ) {
        await res.text();
        const broken = new ReadableStream({ start: (c) => c.error(new TypeError("connection reset")) });
        return new Response(broken, { status: res.status, headers: res.headers });
      }
      return res;
    };
    const api = createHttpApi({ baseUrl: url, fetch: cut });
    await api.addToCart(ITEM.sparkling, 1);
    expect(calls).toBe(2);
    expect((await api.getCart()).lines[0]!.quantity).toBe(1);
  });

  it("polling fallback notifies subscribers when the world changes", async () => {
    const url = await sim();
    const api = createHttpApi({ baseUrl: url });
    const seen: number[] = [];
    const off = api.subscribe(ACTOR.dispatcher, (c) => seen.push(c.commandSeq ?? -1));
    cleanup.push(off);
    await new Promise((r) => setTimeout(r, 300));
    await api.addToCart(ITEM.ice, 1);
    await new Promise((r) => setTimeout(r, 2500));
    expect(seen.length).toBeGreaterThan(0);
  });

  it("resolveSimUrl only accepts local origins from the query string", () => {
    const g = globalThis as { location?: { search: string }; localStorage?: Storage };
    const store = new Map<string, string>();
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    } as Storage;
    g.location = { search: "?sim=https://evil.example.com" };
    expect(resolveSimUrl(null)).toBeNull();
    g.location = { search: "?sim=http://localhost:4100/x" };
    expect(resolveSimUrl(null)).toBe("http://localhost:4100");
    g.location = { search: "" };
    expect(resolveSimUrl("http://localhost:4000")).toBe("http://localhost:4100");
    // A second tab opened without the query keeps the shared world (it was remembered per origin).
    expect(resolveSimUrl(null)).toBe("http://localhost:4100");
    g.location = { search: "?sim=off" };
    expect(resolveSimUrl("http://localhost:4000")).toBeNull();
    delete g.location;
    delete g.localStorage;
  });
});
