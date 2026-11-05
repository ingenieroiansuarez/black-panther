import { ACTOR, ITEM } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

const ROSE = "Sparkling Rosé, 750 ml";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screenshots/m5-3a-${name}.png`, fullPage: true });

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

test.beforeEach(async () => {
  await control("/v1/sim/reset", { seed: 1 });
});

test.describe("M5.3a partner portal across apps", () => {
  test("a partner reprices and hides a listing; the customer sees it and the cart keeps its price", async ({
    browser,
  }) => {
    const shopper = await open(browser, APP.customer, `/items/${ITEM.sparkling}`, true);
    const partner = await open(browser, APP.partners, "/catalog");
    const detail = shopper.getByTestId("item-detail");
    await expect(detail).toContainText("$32.00");
    await shopper.getByTestId("detail-add").click();
    await expect(shopper.getByTestId("cart-count")).toHaveText("1");

    const card = partner.getByTestId(`listing-${ITEM.sparkling}`);
    await card.getByTestId("listing-price").fill("35.50");
    await card.getByTestId("listing-save").click();
    await expect(partner.getByTestId("toast")).toContainText("Listing updated.");
    await expect(card).toContainText("$35.50");

    // The customer's open page updates live; the cart line keeps the price that was shown.
    await expect(detail).toContainText("$35.50");
    await shopper.getByTestId("cart-link").click();
    await expect(shopper.getByText("$32.00").first()).toBeVisible();

    await card.getByTestId("listing-toggle").click();
    await expect(card).toContainText("Hidden");
    await shot(partner, "partner-catalog-hidden");
    await shopper.goto(`${APP.customer}/?sim=${encodeURIComponent(SIM)}`);
    await expect(shopper.getByRole("button", { name: /^Add / }).first()).toBeVisible();
    await expect(shopper.getByRole("button", { name: `Add ${ROSE} to cart` })).toHaveCount(0);
    await shot(shopper, "customer-catalog-without-hidden");

    // The audit journal records the change and replays to the same state.
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("a new customer order shows on the dashboard and in the partner's notifications", async ({
    browser,
  }) => {
    const partner = await open(browser, APP.partners);
    await expect(partner.getByTestId("tile-unread")).toContainText("0");
    const shopper = await open(browser, APP.customer, `/items/${ITEM.sparkling}`, true);
    await shopper.getByTestId("detail-add").click();
    await shopper.getByTestId("cart-link").click();
    await shopper.getByTestId("checkout").click();
    await shopper.getByTestId("place-order").click();
    await expect(shopper.getByTestId("checkout-success")).toBeVisible();

    await expect(partner.getByTestId("tile-incoming")).toContainText("1");
    await expect(partner.getByTestId("tile-unread")).toContainText("1");
    await partner.getByTestId("tile-unread").getByRole("link").click();
    const n = partner.getByTestId("notification").first();
    await expect(n).toHaveAttribute("data-read", "false");
    await shot(partner, "partner-notifications");
    await n.getByRole("link").click();
    await expect(partner.getByTestId("order-history")).toContainText("Created");
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });
});
