import type { Me } from "@bp/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTOR, ACTORS } from "./seed";
import { createSignedInApi, resolveApiUrl, streamChanges, type ApiChange } from "./session";

const me: Me = {
  user: { id: ACTOR.customerA, name: "Customer A" },
  membership: { id: ACTOR.customerA, role: "CUSTOMER", organizationId: null, organizationName: null },
  actor: ACTORS.find((a) => a.id === ACTOR.customerA)!,
};
const token = "t".repeat(40);

/** A stream response that sends `chunks` and then ends. */
const sse = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

describe("streamChanges", () => {
  it("resumes where the stream started when it ended before any event (a host's time limit)", async () => {
    const urls: string[] = [];
    const f = (async (input: string | URL | Request) => {
      urls.push(String(input));
      if (urls.length === 1) return sse(['event: hello\ndata: {"cursor":41}\n\n']);
      return new Response(JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "x" } }), {
        status: 401,
      });
    }) as typeof fetch;
    let signedOut = 0;
    const stop = streamChanges({
      baseUrl: "http://api",
      token,
      fetch: f,
      onChange: () => undefined,
      onSignedOut: () => signedOut++,
    });
    await until(() => signedOut === 1);
    stop();
    expect(urls).toEqual(["http://api/v1/events/stream", "http://api/v1/events/stream?cursor=41"]);
  });

  it("reads notices split across chunks, sends the token, and resumes after the last position", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      if (calls.length === 1)
        return sse([
          'event: hello\ndata: {"cursor":0}\n\n: ping\n\nid: 7\nevent: ch',
          'ange\ndata: {"position":7,"topic":"order.created"}\r\n\r\n',
        ]);
      return new Response(JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "x" } }), {
        status: 401,
      });
    }) as typeof fetch;
    const seen: ApiChange[] = [];
    let signedOut = 0;
    const stop = streamChanges({
      baseUrl: "http://api",
      token,
      fetch: f,
      onChange: (c) => seen.push(c),
      onSignedOut: () => signedOut++,
    });
    await until(() => signedOut === 1);
    stop();
    expect(seen).toEqual([
      { kind: "hello", cursor: 0 },
      { kind: "change", position: 7, topic: "order.created" },
    ]);
    expect(calls.map((c) => c.url)).toEqual([
      "http://api/v1/events/stream",
      "http://api/v1/events/stream?cursor=7",
    ]);
    expect(calls.every((c) => c.auth === `Bearer ${token}`)).toBe(true);
  });
});

describe("createSignedInApi", () => {
  it("returns to sign-in once when the session stops working, and does not retry a dead token", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return new Response(
        JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "Sign in", correlationId: "c" } }),
        { status: 401 }
      );
    }) as typeof fetch;
    const onSignedOut = vi.fn();
    const api = createSignedInApi({ baseUrl: "http://api/v1", token, me, onSignedOut, fetch: f });
    expect(api.baseUrl).toBe("http://api");
    await expect(api.getCart()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(api.listOrders()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(calls).toBe(1);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
  });

  it("signs out on the server and locally even when the server cannot be reached", async () => {
    const urls: string[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      urls.push(`${init?.method ?? "GET"} ${String(input)}`);
      throw new TypeError("offline");
    }) as typeof fetch;
    const onSignedOut = vi.fn();
    const api = createSignedInApi({ baseUrl: "http://api", token, me, onSignedOut, fetch: f });
    await api.signOut();
    expect(urls).toEqual(["DELETE http://api/v1/auth/session"]);
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    await expect(api.getCart()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });
});

describe("resolveApiUrl", () => {
  const store = new Map<string, string>();
  const at = (search: string) => {
    vi.stubGlobal("location", { search });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  };
  afterEach(() => vi.unstubAllGlobals());

  it("takes a local ?api=, remembers it, and lets ?api=off or ?sim= switch away", () => {
    at("");
    expect(resolveApiUrl(null)).toBeNull();
    expect(resolveApiUrl("https://api.example.com/v1")).toBe("https://api.example.com");
    at("?api=http://localhost:4200/v1");
    expect(resolveApiUrl(null)).toBe("http://localhost:4200");
    at("");
    expect(resolveApiUrl(null)).toBe("http://localhost:4200");
    at("?sim=http://localhost:4000");
    expect(resolveApiUrl("https://api.example.com")).toBeNull();
    at("?api=http://localhost:4200");
    expect(resolveApiUrl(null)).toBe("http://localhost:4200");
    at("?api=off");
    expect(resolveApiUrl(null)).toBeNull();
  });

  it("follows ?api= and ?api=off even when storage refuses to save them", () => {
    vi.stubGlobal("location", { search: "?api=http://localhost:4200" });
    vi.stubGlobal("localStorage", {
      getItem: () => "http://localhost:4300",
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    });
    expect(resolveApiUrl("https://api.example.com")).toBe("http://localhost:4200");
    vi.stubGlobal("location", { search: "?api=off" });
    expect(resolveApiUrl("https://api.example.com")).toBeNull();
    vi.stubGlobal("location", { search: "?sim=http://localhost:4000" });
    expect(resolveApiUrl("https://api.example.com")).toBeNull();
  });

  it("refuses a remote ?api=, so a link cannot send a sign-in elsewhere", () => {
    store.clear();
    at("?api=https://evil.example");
    expect(resolveApiUrl(null)).toBeNull();
  });
});
