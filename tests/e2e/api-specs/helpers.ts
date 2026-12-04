import { ACTOR, createRestApi, SEED_ADDRESSES, type MockApi } from "@bp/api-client";
import { expect, type Browser, type Page } from "@playwright/test";
import { API } from "../playwright.api.config";

/** Shared helpers for the suites against the API: direct calls as any demo actor, reset, sign-in. */
const tokens = new Map<string, string>();

export async function call<T = unknown>(
  actor: string,
  method: string,
  path: string,
  opts: { body?: unknown; version?: number } = {}
): Promise<T> {
  let token = tokens.get(actor);
  if (!token) {
    const r = await fetch(`${API}/v1/auth/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "dev", userId: actor }),
    });
    token = ((await r.json()) as { data: { token: string } }).data.token;
    tokens.set(actor, token);
  }
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.version !== undefined) headers["if-match"] = String(opts.version);
  const res = await fetch(`${API}/v1${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  const json = (text ? JSON.parse(text) : {}) as { data?: T; error?: { code: string } };
  expect(json.error, `${method} ${path}`).toBeUndefined();
  return json.data as T;
}

/** Back to the demo world. It ends every session, so the apps must sign in again. */
export async function resetWorld() {
  await call(ACTOR.orgAdmin, "POST", "/sim/reset", { body: {} });
  tokens.clear();
}

export async function signIn(page: Page, origin: string, actor: string = ACTOR.customerA, path = "/") {
  await page.goto(`${origin}${path}?api=${encodeURIComponent(API)}`);
  await expect(page.getByTestId("sign-in")).toBeVisible();
  await page.getByTestId(`sign-in-as-${actor}`).click();
  await expect(page.getByTestId("sign-in")).toHaveCount(0);
}

/** Each person gets their own browser context (separate storage, as on separate devices). */
export async function signedIn(browser: Browser, origin: string, actor: string, path = "/", mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}
  );
  const page = await context.newPage();
  await signIn(page, origin, actor, path);
  return page;
}

export const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/api/screenshots/${name}.png`, fullPage: true });

/**
 * The whole client surface over REST, signed in per actor with the development provider: the same
 * calls the apps make, for setup steps that earlier suites already cover in a browser. Make a new one
 * after each reset, because a reset ends every session.
 */
export const restWorld = () => createRestApi({ baseUrl: API, customerActorId: ACTOR.customerA });

let keySeq = 0;
/** Checks out everything in Customer A's cart with the simulated card. */
export async function checkoutCart(api: MockApi) {
  const cart = await api.getCart();
  const key = `e2e-${Date.now()}-${keySeq++}`;
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-confirm`
  );
}

/**
 * The API keeps its record in PostgreSQL and publishes every change to an append-only journal; it is
 * not an event log the simulator replays to rebuild state (ADR-029 §8). Where the simulator suites
 * check that replay matches the live state, these check that each step of the flow reached the
 * journal, in order. Logs what it found when the check fails.
 */
export async function expectJournaled(api: MockApi, eventTypes: string[]) {
  const seen = (await api.ops(ACTOR.orgAdmin).listAudit(500)).map((e) => e.eventType).reverse();
  let at = 0;
  for (const t of seen) if (t === eventTypes[at]) at++;
  expect(at, `journal in order: ${seen.join(", ")}`).toBe(eventTypes.length);
}

/**
 * Waits until a page has made no API calls for `quietMs`. Playwright's "networkidle" never comes on
 * the API, because the live event stream stays open; this ignores it.
 */
export async function quiet(page: Page, quietMs = 500) {
  let last = Date.now();
  const bump = (r: { url(): string }) => {
    if (!r.url().includes("/events/stream")) last = Date.now();
  };
  page.on("request", bump);
  page.on("requestfinished", bump);
  await expect.poll(() => Date.now() - last, { timeout: 15_000 }).toBeGreaterThan(quietMs);
  page.off("request", bump);
  page.off("requestfinished", bump);
}
