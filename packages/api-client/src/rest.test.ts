import { describe, expect, it } from "vitest";
import { ACTOR } from "./seed";
import { apiRoot, createRestApi } from "./rest";

/** A fetch that records URLs and answers sign-in, then hands the rest to `then`. */
function fakeFetch(then: (url: string) => Promise<Response>) {
  const urls: string[] = [];
  const f = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/auth/session"))
      return new Response(JSON.stringify({ data: { token: "t".repeat(40) } }), { status: 201 });
    return then(url);
  }) as typeof fetch;
  return { f, urls };
}

describe("createRestApi", () => {
  it("reaches the API's /v1 root from an origin or from the root itself", async () => {
    expect(apiRoot("http://localhost:4200")).toBe("http://localhost:4200/v1");
    expect(apiRoot("http://localhost:4200/")).toBe("http://localhost:4200/v1");
    expect(apiRoot("http://localhost:4200/v1/")).toBe("http://localhost:4200/v1");
    const { f, urls } = fakeFetch(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const api = createRestApi({
      baseUrl: "http://localhost:4200",
      customerActorId: ACTOR.customerA,
      fetch: f,
    });
    await api.listOrders();
    expect(urls).toEqual(["http://localhost:4200/v1/auth/session", "http://localhost:4200/v1/orders"]);
  });

  it("never promises that a command whose answer was lost changed nothing", async () => {
    const { f, urls } = fakeFetch(async () => {
      throw new TypeError("socket hang up");
    });
    const api = createRestApi({ baseUrl: "http://api", customerActorId: ACTOR.customerA, fetch: f });
    const e = await api.addToCart("x", 1).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    expect((e as Error).message).toMatch(/may or may not/);
    // An unkeyed command is not sent again: it could be counted twice.
    expect(urls.filter((u) => u.endsWith("/cart/lines"))).toHaveLength(1);
  });
});
