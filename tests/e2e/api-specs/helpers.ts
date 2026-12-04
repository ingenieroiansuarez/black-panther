import { ACTOR } from "@bp/api-client";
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
