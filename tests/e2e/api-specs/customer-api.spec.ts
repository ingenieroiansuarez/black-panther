import AxeBuilder from "@axe-core/playwright";
import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { API, MOBILE, WEB } from "../playwright.api.config";

/**
 * M6.6b: the customer apps on the production API. Sign-in offers what the API's provider can do (the
 * demo account under the development provider), every screen reads and writes PostgreSQL through
 * REST, and changes other people make arrive over the event stream without a reload.
 */
const ROSE = "Sparkling Rosé, 750 ml";
const tokens = new Map<string, string>();

async function call<T = unknown>(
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
async function resetWorld() {
  await call(ACTOR.orgAdmin, "POST", "/sim/reset", { body: {} });
  tokens.clear();
}

async function signIn(page: Page, origin: string) {
  await page.goto(`${origin}/?api=${encodeURIComponent(API)}`);
  await expect(page.getByTestId("sign-in")).toBeVisible();
  await page.getByTestId(`sign-in-as-${ACTOR.customerA}`).click();
  await expect(page.getByTestId("sign-in")).toHaveCount(0);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/api/screenshots/${name}.png`, fullPage: true });

test.beforeEach(resetWorld);

test("web: signs in with the demo account, orders through the API, and sees the partner accept live", async ({
  page,
}) => {
  await page.goto(`${WEB}/?api=${encodeURIComponent(API)}`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByTestId(`sign-in-as-${ACTOR.customerA}`)).toHaveText("Continue as Customer A");
  // Only working choices: no Google or email buttons until the sign-in service is connected.
  await expect(page.getByTestId("sign-in").getByRole("button")).toHaveCount(1);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await shot(page, "web-sign-in");

  await page.getByTestId(`sign-in-as-${ACTOR.customerA}`).click();
  await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
  await expect(page.getByTestId("cart-count")).toHaveText("1");
  // The cart lives in PostgreSQL, not in the tab.
  const cart = await call<{ lines: { itemId: string; quantity: number }[] }>(ACTOR.customerA, "GET", "/cart");
  expect(cart.lines).toHaveLength(1);

  await page.getByTestId("cart-link").click();
  await page.getByTestId("checkout").click();
  await expect(page.getByTestId("checkout-page")).toBeVisible();
  await page.getByTestId("place-order").click();
  await expect(page.getByTestId("checkout-success")).toBeVisible();
  await page.getByTestId("view-orders").click();
  await page.getByTestId("order-card").first().click();
  // The status badge under the provider's name, not the progress list that names every step.
  const status = page.getByTestId("order-detail").locator(".bp-badge").first();
  await expect(status).toHaveText(/Created/);

  const navigations: string[] = [];
  page.on("framenavigated", (f) => f === page.mainFrame() && navigations.push(f.url()));
  // The partner accepts in their own app (here: straight through the API); the customer's screen
  // updates from the event stream, without a reload.
  const orders = await call<{ id: string; version: number; state: string }[]>(
    ACTOR.partnerHarbor,
    "GET",
    "/partner/orders"
  );
  const placed = orders.find((o) => o.state === "PLACED" || o.state === "CREATED")!;
  await call(ACTOR.partnerHarbor, "POST", `/partner/orders/${placed.id}/accept`, {
    body: {},
    version: placed.version,
  });
  await expect(status).toHaveText(/Accepted/);
  expect(navigations).toEqual([]);
  await shot(page, "web-order-live");
});

test("web: the session survives a reload, and signing out returns to sign-in", async ({ page }) => {
  await signIn(page, WEB);
  await page.goto(`${WEB}/profile`);
  await expect(page.getByTestId("profile-signed-in")).toHaveText(
    "Signed in as Customer A with a demo account."
  );
  await page.reload();
  await expect(page.getByTestId("profile-signed-in")).toBeVisible();
  await shot(page, "web-profile");
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("sign-in")).toBeVisible();
  await expect(page.getByTestId("sign-in-ended")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("sign-in")).toBeVisible();
});

test("web: when the session ends elsewhere (a world reset), the app returns to sign-in and says why", async ({
  page,
}) => {
  await signIn(page, WEB);
  await expect(page.getByTestId("cart-count")).toBeVisible();
  await resetWorld();
  await expect(page.getByTestId("sign-in-ended")).toHaveText(
    "Your session ended. Sign in again to continue."
  );
  await page.getByTestId(`sign-in-as-${ACTOR.customerA}`).click();
  await expect(page.getByTestId("sign-in")).toHaveCount(0);
});

test("web: an API that cannot be reached shows a retry, not a broken screen", async ({ page }) => {
  await page.goto(`${WEB}/?api=${encodeURIComponent("http://localhost:4499")}`);
  await expect(page.getByTestId("sign-in-unreachable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  // ?api=off goes back to the in-app world.
  await page.goto(`${WEB}/?api=off`);
  await expect(page.getByRole("button", { name: `Add ${ROSE} to cart` })).toBeVisible();
});

test("mobile web build: signs in and keeps the cart in the API", async ({ page }) => {
  await signIn(page, MOBILE);
  await page.getByRole("tab", { name: "Delivery" }).click();
  await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
  await expect(page.getByRole("tab", { name: "Cart, 1 items" })).toBeVisible();
  const cart = await call<{ lines: unknown[] }>(ACTOR.customerA, "GET", "/cart");
  expect(cart.lines).toHaveLength(1);
  await page.getByTestId("account-link").click();
  await expect(page.getByTestId("account-signed-in")).toBeVisible();
  await shot(page, "mobile-account");
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("sign-in")).toBeVisible();
});
