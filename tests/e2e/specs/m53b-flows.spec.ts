import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screenshots/m5-3b-${name}.png`, fullPage: true });

let keySeq = 0;
async function rpc<T>(
  actor: string,
  facet: "customer" | "ops",
  method: string,
  ...args: unknown[]
): Promise<T> {
  const res = await fetch(`${SIM}/v1/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-demo-actor": actor,
      "idempotency-key": `m53b-e2e-${Date.now()}-${keySeq++}`,
    },
    body: JSON.stringify({ facet, method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}
const customer = <T>(method: string, ...args: unknown[]) =>
  rpc<T>(ACTOR.customerA, "customer", method, ...args);

async function control(path: string, body: unknown = {}) {
  const res = await fetch(`${SIM}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: JSON.stringify(body),
  });
  expect(res.status, path).toBe(200);
  return ((await res.json()) as { data: Record<string, unknown> }).data;
}

async function open(browser: Browser, base: string, path = "/", mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}
  );
  const page = await context.newPage();
  await page.goto(`${base}${path}?sim=${encodeURIComponent(SIM)}`);
  return page;
}

const nav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Portal navigation" })
    .getByRole("link", { name, exact: true })
    .click();

test.beforeEach(async () => {
  await control("/v1/sim/reset", { seed: 1 });
});

test.describe("M5.3b admin screens across apps", () => {
  test("a help request reaches support's notifications live; the org admin hides a listing from customers", async ({
    browser,
  }) => {
    const admin = await open(browser, APP.admin, "/notifications");
    await admin.getByTestId("actor-select").selectOption(ACTOR.support);
    await expect(admin.getByTestId("view-empty")).toBeVisible();

    await customer("addToCart", ITEM.sparkling, 1);
    const cart = await customer<{ id: string; lines: { id: string }[] }>("getCart");
    const cs = await customer<{ id: string }>(
      "createCheckout",
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      `m53b-create-${Date.now()}`
    );
    const done = await customer<{ orderIds: string[] }>(
      "confirmCheckout",
      cs.id,
      {
        addressId: SEED_ADDRESSES[0]!.id,
        window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
        paymentMethod: "SIM_CARD_OK",
      },
      `m53b-confirm-${Date.now()}`
    );
    await customer("openTicket", { orderId: done.orderIds[0], message: "One bottle is missing from my bag" });
    const n = admin.getByTestId("notification").first();
    await expect(n).toContainText("New help request");
    await shot(admin, "support-notification");
    await n.getByRole("link").click();
    await expect(admin).toHaveURL(/\/support/);

    // The org admin hides a listing; the shopper's catalog drops it.
    const shopper = await open(browser, APP.customer, "/", true);
    await expect(shopper.getByRole("button", { name: "Add Sparkling Rosé, 750 ml to cart" })).toBeVisible();
    await admin.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
    await nav(admin, "Catalog");
    const card = admin.getByTestId(`listing-${ITEM.sparkling}`);
    await card.getByTestId("listing-toggle").click();
    await expect(card).toContainText("Hidden");
    await shopper.reload();
    await expect(shopper.getByRole("button", { name: /^Add / }).first()).toBeVisible();
    await expect(shopper.getByRole("button", { name: "Add Sparkling Rosé, 750 ml to cart" })).toHaveCount(0);
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("the scenario runner resets the shared world, runs a storyboard scenario and checks replay", async ({
    browser,
  }) => {
    const admin = await open(browser, APP.admin, "/scenarios");
    await admin.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
    const row = admin.getByTestId("scenario-E2E-001");
    await expect(row).toContainText("Ready");
    await row.getByTestId("scenario-run").click();
    await expect(row).toContainText("This resets the shared world");
    await row.getByTestId("scenario-run-confirm").click();
    const result = admin.getByTestId("scenario-result");
    await expect(result).toContainText("E2E-001 · Scenario passed", { timeout: 20_000 });
    await expect(admin.getByTestId("scenario-replay")).toContainText("rebuilds the same state");
    await shot(admin, "scenario-runner");
    await nav(admin, "System");
    await expect(admin.getByTestId("system-health")).toContainText("Running");
  });
});
