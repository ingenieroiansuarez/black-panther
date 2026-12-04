import AxeBuilder from "@axe-core/playwright";
import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, API, DRIVER, PARTNERS, PROFESSIONALS, WEB } from "../playwright.api.config";
import { resetWorld, shot, signedIn } from "./helpers";

/**
 * M6.6c: the partner, professional, admin and driver apps on the production API. Each person signs in
 * with their own demo account (the switcher stays for the simulator and in-app worlds), and one order
 * moves from the customer through the partner, dispatch and the driver, live in every app.
 */
const ROSE = "Sparkling Rosé, 750 ml";

test.beforeEach(resetWorld);

test("customer, partner, dispatcher and driver move one order to delivered on the API, live", async ({
  browser,
}) => {
  const customer = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
  const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
  const dispatcher = await signedIn(browser, ADMIN, ACTOR.dispatcher, "/dispatch");
  const driver = await signedIn(browser, DRIVER, ACTOR.driverA, "/", true);

  await expect(partner.getByTestId("signed-in-as")).toContainText("Harbor Cellars");
  await expect(partner.getByTestId("sim-mode")).toContainText(API);
  await expect(partner.getByTestId("view-empty")).toBeVisible();
  await expect(driver.getByText("No offers right now")).toBeVisible();

  // 1. The customer orders.
  await customer.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
  await expect(customer.getByTestId("cart-count")).toHaveText("1");
  await customer.getByTestId("cart-link").click();
  await customer.getByTestId("checkout").click();
  await customer.getByTestId("place-order").click();
  await expect(customer.getByTestId("checkout-success")).toBeVisible();
  await customer.getByTestId("view-orders").click();
  await customer.getByTestId("order-card").first().click();
  const badge = customer.getByTestId("order-detail").locator(".bp-badge").first();
  await expect(badge).toHaveText(/Created/);

  // 2. The partner app was already open: the order arrives from the stream, without a reload.
  const card = partner.locator("li[data-testid^='order-']").first();
  await expect(card).toContainText("Created");
  await expect(card).toContainText(ROSE);
  await shot(partner, "partner-sees-order");
  await card.getByTestId("order-accept").click();
  await expect(badge).toHaveText(/Accepted/);
  await card.getByTestId("order-prepare").click();
  await card.getByTestId("order-ready").click();
  await expect(card.getByTestId("order-delivery")).toHaveText("Delivery: Waiting for a driver");

  // 3. Dispatch offers it to Driver A.
  const delivery = dispatcher.locator("[data-testid^='delivery-']").first();
  await expect(delivery).toBeVisible();
  await delivery.getByTestId("dsp-offer").click();
  await expect(delivery.getByTestId("dsp-current")).toHaveText("Offered to Driver A");
  await shot(dispatcher, "dispatch-offered");

  // 4. The driver's phone gets the offer and completes the delivery with the simulated check.
  await expect(driver.getByTestId("offer").first()).toBeVisible();
  await driver.getByTestId("offer-accept").first().click();
  await expect(customer.getByTestId("tracking-state")).toHaveText("Driver assigned");
  await driver.getByTestId("job-arrive-pickup").click();
  await driver.getByTestId("pickup-note").fill("Sealed, count matches");
  await driver.getByTestId("job-pickup").click();
  await driver.getByTestId("job-depart").click();
  await expect(customer.getByTestId("tracking-state")).toHaveText("On the way");
  await driver.getByTestId("job-arrive-dropoff").click();
  await expect(driver.getByTestId("verify")).toContainText("Never photograph or record a real ID");
  await driver.getByTestId("job-pass").click();
  await expect(driver.getByTestId("toast")).toContainText("Delivery completed");

  // 5. Everyone converges on the same record.
  await expect(badge).toHaveText(/Delivered/);
  await expect(delivery).toContainText("Delivered");
  await shot(customer, "customer-delivered");
  await shot(driver, "driver-done");
});

const PORTALS: Array<{
  name: string;
  origin: string;
  accounts: string[];
  check: (p: Page) => Promise<void>;
}> = [
  {
    name: "partners",
    origin: PARTNERS,
    accounts: [ACTOR.partnerHarbor, ACTOR.partnerGaslamp, ACTOR.partnerEventCo],
    check: (p) => expect(p.getByTestId("view-empty")).toBeVisible(),
  },
  {
    name: "professionals",
    origin: PROFESSIONALS,
    accounts: [ACTOR.bartender1, ACTOR.djCoastal],
    check: (p) => expect(p.getByTestId("sim-console")).toBeVisible(),
  },
  {
    name: "admin",
    origin: ADMIN,
    accounts: [ACTOR.dispatcher, ACTOR.support, ACTOR.orgAdmin],
    check: (p) => expect(p.getByTestId("sim-console")).toBeVisible(),
  },
];

for (const portal of PORTALS)
  test(`${portal.name}: offers only its own people's demo accounts, signs in and out`, async ({ page }) => {
    await page.goto(`${portal.origin}/?api=${encodeURIComponent(API)}`);
    await expect(page.getByTestId("sign-in")).toBeVisible();
    const buttons = page.getByTestId("sign-in").locator("[data-testid^='sign-in-as-']");
    await expect(buttons).toHaveCount(portal.accounts.length);
    for (const id of portal.accounts) await expect(page.getByTestId(`sign-in-as-${id}`)).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
    await shot(page, `${portal.name}-sign-in`);

    await page.getByTestId(`sign-in-as-${portal.accounts[0]}`).click();
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    // No demo actor switcher on the API: who you are comes from your session.
    await expect(page.getByTestId("actor-select")).toHaveCount(0);
    await portal.check(page);
    await page.reload();
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("sign-in")).toBeVisible();
    await expect(page.getByTestId("sign-in-ended")).toHaveCount(0);
  });

test("driver: offers the demo drivers, signs in and out", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await context.newPage();
  await page.goto(`${DRIVER}/?api=${encodeURIComponent(API)}`);
  await expect(page.getByTestId(`sign-in-as-${ACTOR.driverA}`)).toBeVisible();
  await expect(page.getByTestId(`sign-in-as-${ACTOR.driverB}`)).toBeVisible();
  await page.getByTestId(`sign-in-as-${ACTOR.driverB}`).click();
  await expect(page.getByTestId("driver-name")).toHaveText("Driver B");
  await expect(page.getByTestId("switch-driver")).toHaveCount(0);
  await page.getByRole("tab", { name: "Profile" }).click();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("sign-in")).toBeVisible();
});

test("the simulation console drives the API: a demo booking reaches the professional live, and a reset signs everyone out", async ({
  browser,
}) => {
  const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin);
  const pro = await signedIn(browser, PROFESSIONALS, ACTOR.bartender1);
  await expect(admin.getByTestId("sim-clock")).toContainText("Virtual clock");
  await admin.getByTestId("sim-demo-booking").click();
  await expect(pro.locator("[data-testid^='booking-']").first()).toBeVisible();
  await shot(pro, "professional-booking-live");
  await admin.getByTestId("sim-reset").click();
  await expect(pro.getByTestId("sign-in-ended")).toBeVisible();
  await expect(admin.getByTestId("sign-in-ended")).toBeVisible();
});
