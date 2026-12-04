import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, API, DRIVER, MOBILE, PARTNERS, PROFESSIONALS, WEB } from "../playwright.api.config";
import { quiet, resetWorld, restWorld, signedIn, signIn } from "./helpers";

/**
 * M6.6c2: the QA regressions (specs/qa, specs/qa-regressions) on the production API, each app signed
 * in as its own person.
 */
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const WEB_APPS: Array<[string, string]> = [
  [WEB, ACTOR.customerA],
  [PARTNERS, ACTOR.partnerHarbor],
  [PROFESSIONALS, ACTOR.bartender1],
  [ADMIN, ACTOR.orgAdmin],
];

test.beforeEach(resetWorld);

test("every web app signs in and hydrates without a React error, and every first paint matches", async ({
  browser,
}) => {
  for (const [base, actor] of WEB_APPS) {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, base, actor);
    await page.reload();
    await expect(page.getByTestId("sign-in")).toHaveCount(0);
    await expect(page.getByText("Black Panther").first()).toBeVisible();
    await quiet(page);
    expect(errors, base).toEqual([]);
    await page.context().close();
  }
});

test("portals keep Spanish after a reload, and admin never queries as another role", async ({ browser }) => {
  for (const [base, actor] of WEB_APPS.slice(1)) {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, base, actor);
    await page.getByTestId("locale-select").selectOption("es");
    await expect(page.getByText("Saltar al contenido principal")).toBeAttached();
    await page.reload();
    await expect(page.getByTestId("locale-select")).toHaveValue("es");
    await expect(page.getByText("Saltar al contenido principal")).toBeAttached();
    await page.context().close();
  }
  const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin, "/users");
  const refused: string[] = [];
  admin.on("response", (r) => {
    if (r.status() === 403) refused.push(r.url());
  });
  await admin.reload();
  await expect(admin.getByTestId("signed-in-as")).toContainText("Org Admin");
  await quiet(admin);
  expect(refused).toEqual([]);
});

test("a language choice survives a reload in the mobile apps", async ({ browser }) => {
  const driver = await signedIn(browser, DRIVER, ACTOR.driverA, "/", true);
  await expect(driver.getByText("Available for offers")).toBeVisible();
  await driver.getByText("ES", { exact: true }).click();
  await expect(driver.getByText("Available for offers")).toHaveCount(0);
  await driver.reload();
  await expect(driver.getByTestId("driver-name")).toBeVisible();
  await expect(driver.getByText("Available for offers")).toHaveCount(0);

  const customer = await signedIn(browser, MOBILE, ACTOR.customerA, "/", true);
  await customer.getByTestId("account-link").click();
  await customer.getByTestId("account-lang-es").click();
  await customer.reload();
  await expect(customer.getByTestId("sign-in")).toHaveCount(0);
  await expect(customer.getByText("What are we celebrating tonight?")).toHaveCount(0);
});

test("the planner names an item short of stock and blocks Next until it fits", async ({ browser }) => {
  // 300 guests need 60 bottles: more than any similar drink has, so the draft can't swap it away.
  const customer = await signedIn(browser, WEB, ACTOR.customerA, "/ai", true);
  await customer.getByTestId("ai-prompt").fill("Rooftop birthday for 300 guests on Saturday");
  await customer.getByTestId("ai-submit").click();
  await customer.getByRole("button", { name: "Approve and review in planner" }).click();
  await customer.getByTestId("wz-next").click();
  await expect(customer.getByTestId("wz-stock-short").first()).toHaveText("Only 40 available");
  await expect(customer.getByTestId("wz-next")).toBeDisabled();

  // A restock in the partner's app unblocks Next live, without a reload.
  const harbor = restWorld().ops(ACTOR.partnerHarbor);
  const rose = (await harbor.listInventory()).find((p) => p.title.startsWith("Sparkling Ros"))!;
  const restocked = await harbor.adjustInventory(rose.itemId, 60, rose.version);
  await expect(customer.getByTestId("wz-next")).toBeEnabled();
  await harbor.adjustInventory(rose.itemId, 40, restocked.version);
  await expect(customer.getByTestId("wz-next")).toBeDisabled();

  const decrease = customer.getByRole("button", { name: "Decrease quantity of Sparkling Rosé, 750 ml" });
  for (let i = 0; i < 20; i++) await decrease.click();
  await expect(customer.getByTestId("wz-stock-blocked")).toHaveCount(0);
  await expect(customer.getByTestId("wz-next")).toBeEnabled();
});

test("wide tables, long selects and the bottom tabs stay inside a phone screen", async ({ browser }) => {
  // Long order labels in the help form's select used to widen the page.
  await restWorld().ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
  const customer = await signedIn(browser, WEB, ACTOR.customerA, "/support", true);
  await expect(customer.getByTestId("support-order").locator("option")).not.toHaveCount(1);
  expect(await overflow(customer)).toBeLessThanOrEqual(0);
  const nav = customer.locator(".topnav a");
  await expect(nav).toHaveCount(6);
  for (const link of await nav.all()) {
    const box = (await link.boundingBox())!;
    expect(box.x + box.width, await link.innerText()).toBeLessThanOrEqual(390);
  }

  for (const path of ["/orders", "/journal"]) {
    const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin, path, true);
    await quiet(admin);
    expect(await overflow(admin), path).toBeLessThanOrEqual(1);
    await admin.context().close();
  }
});

test("a customer on the API has no simulation controls", async ({ browser }) => {
  const page = await signedIn(browser, WEB, ACTOR.customerA);
  await page.getByTestId("sim-panel").locator("summary").click();
  await expect(page.getByTestId("sim-mode")).toContainText(API);
  await expect(page.getByTestId("sim-reset")).toHaveCount(0);
  await expect(page.getByTestId("sim-timeout")).toHaveCount(0);
});

test("the professional decides a cancellation and the customer sees it", async ({ browser }) => {
  const customer = await signedIn(browser, WEB, ACTOR.customerA, "/services");
  await customer.getByRole("button", { name: "Add Mixologist, hourly to cart" }).click();
  await expect(customer.getByTestId("cart-count")).toHaveText("1");
  await customer.goto(`${WEB}/cart`);
  await customer.getByRole("button", { name: /Check out 1 selected/ }).click();
  await customer.getByRole("button", { name: "Place order (simulated)" }).click();
  await customer.getByRole("link", { name: "View orders" }).click();
  await customer.locator("main a[href^='/orders/']").first().click();
  await customer.getByTestId("order-cancel").click();
  await expect(customer.getByTestId("order-advance")).toHaveCount(0);

  const pro = await signedIn(browser, PROFESSIONALS, ACTOR.bartender1);
  await pro.getByTestId("bk-approve-cancel").click();
  await expect(pro.getByTestId("bk-approve-cancel")).toHaveCount(0);

  await expect(customer.getByText("Cancelled").first()).toBeVisible();
});
