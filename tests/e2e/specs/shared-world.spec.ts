import { ACTOR } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

const ROSE = "Sparkling Rosé, 750 ml";
const ICE = "Clear Ice Cubes, 10 lb";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screenshots/m4-${name}.png`, fullPage: true });

async function control(path: string, body: unknown = {}) {
  const res = await fetch(`${SIM}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: JSON.stringify(body),
  });
  expect(res.status, path).toBe(200);
  return ((await res.json()) as { data: Record<string, unknown> }).data;
}

async function simState() {
  const res = await fetch(`${SIM}/v1/sim/state`, { headers: { "x-demo-actor": ACTOR.orgAdmin } });
  return ((await res.json()) as { data: { commandSeq: number; counts: Record<string, number> } }).data;
}

/** Each actor gets its own browser context (separate storage, as on separate devices). */
async function open(browser: Browser, base: string, path = "/", mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}
  );
  const page = await context.newPage();
  await page.goto(`${base}${path}?sim=${encodeURIComponent(SIM)}`);
  return page;
}

async function addToCart(page: Page, title: string, count: number) {
  await page.getByRole("button", { name: `Add ${title} to cart` }).click();
  await expect(page.getByTestId("cart-count")).toHaveText(String(count));
}

async function openSim(page: Page) {
  const panel = page.getByTestId("sim-panel");
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open)))
    await panel.locator("summary").click();
}

/**
 * Waits until a page has made no simulator calls for `quietMs`. Apps refetch once when their live
 * stream connects, and an armed "next request" fault goes to whichever request comes first.
 */
async function settle(page: Page, quietMs = 400) {
  let last = Date.now();
  const bump = (r: { url(): string }) => {
    if (r.url().startsWith(SIM)) last = Date.now();
  };
  page.on("request", bump);
  page.on("requestfinished", bump);
  await expect.poll(() => Date.now() - last, { timeout: 10_000 }).toBeGreaterThan(quietMs);
  page.off("request", bump);
  page.off("requestfinished", bump);
}

test.beforeEach(async () => {
  await control("/v1/sim/reset", { seed: 1 });
});

test.describe("M4 shared world across apps", () => {
  test("customer, partner, dispatcher and driver see one order move to delivered, live", async ({
    browser,
  }) => {
    const customer = await open(browser, APP.customer, "/", true);
    const partner = await open(browser, APP.partners);
    const dispatcher = await open(browser, APP.admin, "/dispatch");
    const driver = await open(browser, APP.driver, "/", true);

    await openSim(customer);
    await expect(customer.getByTestId("sim-mode")).toContainText(SIM);
    await expect(partner.getByTestId("sim-mode")).toContainText(SIM);
    await expect(partner.getByTestId("view-empty")).toBeVisible();
    await expect(driver.getByText("No offers right now")).toBeVisible();

    // 1. Customer places a real order in customer-web.
    await addToCart(customer, ROSE, 1);
    await customer.getByTestId("cart-link").click();
    await customer.getByTestId("checkout").click();
    await customer.getByTestId("place-order").click();
    await expect(customer.getByTestId("checkout-success")).toBeVisible();
    await customer.getByTestId("view-orders").click();
    await customer.getByTestId("order-card").first().click();
    const badge = customer.getByTestId("order-detail").locator(".bp-badge").first();
    await expect(badge).toHaveText(/Created/);

    // 2. The partner app was already open: the order arrives without a reload.
    const card = partner.locator("li[data-testid^='order-']").first();
    await expect(card).toContainText("Created");
    await expect(card).toContainText(ROSE);
    await shot(partner, "partner-sees-customer-order");
    await card.getByTestId("order-accept").click();

    // 3. The customer's open order page follows along without a reload.
    await expect(badge).toHaveText(/Accepted/);
    await shot(customer, "customer-sees-accepted");

    await card.getByTestId("order-prepare").click();
    await card.getByTestId("order-ready").click();
    await expect(card.getByTestId("order-delivery")).toHaveText("Delivery: Waiting for a driver");

    // 4. Dispatch sees the delivery and offers it to Driver A.
    const delivery = dispatcher.locator("[data-testid^='delivery-']").first();
    await expect(delivery).toBeVisible();
    await delivery.getByTestId("dsp-offer").click();
    await expect(delivery.getByTestId("dsp-current")).toHaveText("Offered to Driver A");
    await shot(dispatcher, "dispatch-offered");

    // 5. The driver's phone gets the offer and completes the delivery with the simulated check.
    await expect(driver.getByTestId("offer").first()).toBeVisible();
    await shot(driver, "driver-offer");
    await driver.getByTestId("offer-accept").first().click();
    // M5.2: the customer's open order shows schematic tracking with the driver, live.
    await expect(customer.getByTestId("tracking")).toContainText("Driver A");
    await expect(customer.getByTestId("tracking-state")).toHaveText("Driver assigned");
    await driver.getByTestId("job-arrive-pickup").click();
    await driver.getByTestId("pickup-note").fill("Sealed, count matches");
    await driver.getByTestId("job-pickup").click();
    await driver.getByTestId("job-depart").click();
    await expect(customer.getByTestId("tracking-state")).toHaveText("On the way");
    await shot(customer, "customer-tracking");
    await driver.getByTestId("job-arrive-dropoff").click();
    await expect(driver.getByTestId("verify")).toContainText("Never photograph or record a real ID");
    await driver.getByTestId("job-pass").click();
    await expect(driver.getByTestId("toast")).toContainText("Delivery completed");

    // 6. Everyone converges on the same record.
    await expect(badge).toHaveText(/Delivered/);
    await expect(delivery).toContainText("Delivered");
    await shot(customer, "customer-delivered");
    await shot(dispatcher, "dispatch-delivered");

    // The server log replays to the same state.
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("a lost checkout response is retried with the same key: one order, not two", async ({ browser }) => {
    const customer = await open(browser, APP.customer, "/", true);
    const partner = await open(browser, APP.partners);
    let dropped = 0;
    // The first confirmCheckout reaches the server, but the browser never sees the answer.
    await customer.route(`${SIM}/v1/rpc`, async (route) => {
      const body = route.request().postDataJSON() as { method?: string };
      if (body.method === "confirmCheckout" && dropped === 0) {
        dropped++;
        await route.fetch();
        return route.abort("connectionreset");
      }
      return route.continue();
    });

    await addToCart(customer, ROSE, 1);
    await customer.getByTestId("cart-link").click();
    await customer.getByTestId("checkout").click();
    await customer.getByTestId("place-order").click();
    await expect(customer.getByTestId("checkout-success")).toBeVisible();
    expect(dropped).toBe(1);

    await expect(partner.locator("li[data-testid^='order-']")).toHaveCount(1);
    const state = await simState();
    expect(state.counts.orders).toBe(1);
    await customer.goto(`${APP.customer}/orders`);
    await expect(customer.getByTestId("order-card")).toHaveCount(1);
    await shot(customer, "dedupe-one-order");
  });

  test("an injected timeout fails one app's request, changes nothing anywhere, then retry succeeds", async ({
    browser,
  }) => {
    const customer = await open(browser, APP.customer, "/", true);
    const partner = await open(browser, APP.partners);
    await expect(customer.getByRole("button", { name: `Add ${ICE} to cart` })).toBeVisible();
    await expect(partner.getByTestId("view-empty")).toBeVisible();

    await Promise.all([settle(customer), settle(partner)]);

    // The Org Admin injects the fault through the control API; the customer hits it.
    const before = await simState();
    await control("/v1/sim/faults", { kind: "NEXT_REQUEST_TIMEOUT" });
    await customer.getByRole("button", { name: `Add ${ICE} to cart` }).click();
    await expect(customer.getByTestId("toast")).toContainText("didn't respond");
    await expect(customer.getByTestId("cart-count")).toHaveText("0");
    expect((await simState()).counts).toEqual(before.counts);
    await shot(customer, "fault-timeout");

    // Partner app is unaffected and keeps working on the same world.
    await partner.getByTestId("sim-demo-delivery").click();
    await expect(partner.locator("li[data-testid^='order-']")).toHaveCount(1);

    await addToCart(customer, ICE, 1);
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });
});
