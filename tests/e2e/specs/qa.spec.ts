import { ACTOR } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

/** Regressions from the M5 self-review (ADR-025), in the real apps against the shared simulator. */
async function reset() {
  const res = await fetch(`${SIM}/v1/sim/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: "{}",
  });
  expect(res.status).toBe(200);
}

async function open(browser: Browser, base: string, path = "/", width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}${path}?sim=${encodeURIComponent(SIM)}`);
  return { page, errors };
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeEach(reset);

test("the first paint in shared mode matches the server on every web app", async ({ browser }) => {
  for (const base of [APP.customer, APP.partners, APP.professionals, APP.admin]) {
    const { page, errors } = await open(browser, base);
    await expect(page.getByText("Black Panther").first()).toBeVisible();
    await page.waitForTimeout(500);
    expect(errors, base).toEqual([]);
    await page.context().close();
  }
  const { page, errors } = await open(browser, APP.customer, "/profile");
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test("a language choice survives a reload in the portals", async ({ browser }) => {
  const { page } = await open(browser, APP.partners);
  await page.getByTestId("locale-select").selectOption("es");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByTestId("locale-select")).toHaveValue("es");
});

test("a language choice survives a reload in the mobile apps", async ({ browser }) => {
  const driver = (await open(browser, APP.driver)).page;
  await expect(driver.getByText("Available for offers")).toBeVisible();
  await driver.getByText("ES", { exact: true }).click();
  await expect(driver.getByText("Available for offers")).toHaveCount(0);
  const spanish = await driver.locator("body").innerText();
  await driver.reload();
  await expect(driver.getByText("Available for offers")).toHaveCount(0);
  expect((await driver.locator("body").innerText()).slice(0, 80)).toBe(spanish.slice(0, 80));

  const customer = (await open(browser, APP.customerMobile)).page;
  await customer.getByLabel("Profile").click();
  await customer.getByTestId("account-lang-es").click();
  await customer.reload();
  await expect(customer.getByText("What are we celebrating tonight?")).toHaveCount(0);
});

test("the planner names an item short of stock and blocks Next until it fits", async ({ browser }) => {
  // 300 guests need 60 bottles: more than any similar drink has, so the draft can't swap it away.
  const customer = (await open(browser, APP.customer, "/ai", 390)).page;
  await customer.getByTestId("ai-prompt").fill("Rooftop birthday for 300 guests on Saturday");
  await customer.getByTestId("ai-submit").click();
  await customer.getByRole("button", { name: "Approve and review in planner" }).click();
  await customer.getByTestId("wz-next").click();
  await expect(customer.getByTestId("wz-stock-short").first()).toHaveText("Only 40 available");
  await expect(customer.getByTestId("wz-next")).toBeDisabled();

  // A restock in another app unblocks Next live, without a reload.
  const harbor = async <T>(method: string, ...args: unknown[]) => {
    const res = await fetch(`${SIM}/v1/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-demo-actor": ACTOR.partnerHarbor },
      body: JSON.stringify({ facet: "ops", method, args }),
    });
    return ((await res.json()) as { data: T }).data;
  };
  const rose = (await harbor<{ itemId: string; title: string; version: number }[]>("listInventory")).find(
    (p) => p.title.startsWith("Sparkling Ros")
  )!;
  await harbor("adjustInventory", rose.itemId, 60, rose.version);
  await expect(customer.getByTestId("wz-next")).toBeEnabled();
  await harbor("adjustInventory", rose.itemId, 40, rose.version + 1);
  await expect(customer.getByTestId("wz-next")).toBeDisabled();

  const decrease = customer.getByRole("button", { name: "Decrease quantity of Sparkling Rosé, 750 ml" });
  for (let i = 0; i < 20; i++) await decrease.click();
  await expect(customer.getByTestId("wz-stock-blocked")).toHaveCount(0);
  await expect(customer.getByTestId("wz-next")).toBeEnabled();
});

test("wide tables and long selects stay inside a phone screen", async ({ browser }) => {
  for (const [base, path] of [
    [APP.customer, "/support"],
    [APP.admin, "/orders"],
    [APP.admin, "/journal"],
  ] as const) {
    const { page } = await open(browser, base, path, 390);
    await page.waitForTimeout(800);
    expect(await overflow(page), `${base}${path}`).toBeLessThanOrEqual(1);
    await page.context().close();
  }
});

test("a customer on the shared world has no simulation controls", async ({ browser }) => {
  const { page } = await open(browser, APP.customer);
  await page.getByTestId("sim-panel").locator("summary").click();
  await expect(page.getByTestId("sim-mode")).toContainText(SIM);
  await expect(page.getByTestId("sim-reset")).toHaveCount(0);
});

test("the professional decides a cancellation and the customer sees it", async ({ browser }) => {
  const customer = (await open(browser, APP.customer, "/services")).page;
  await customer.getByRole("button", { name: "Add Mixologist, hourly to cart" }).click();
  await expect(customer.getByTestId("cart-count")).toHaveText("1");
  await customer.goto(`${APP.customer}/cart`);
  await customer.getByRole("button", { name: /Check out 1 selected/ }).click();
  await customer.getByRole("button", { name: "Place order (simulated)" }).click();
  await customer.getByRole("link", { name: "View orders" }).click();
  await customer.locator("main a[href^='/orders/']").first().click();
  await customer.getByTestId("order-cancel").click();
  await expect(customer.getByTestId("order-advance")).toHaveCount(0);

  const pro = (await open(browser, APP.professionals)).page;
  await pro.getByTestId("bk-approve-cancel").click();
  await expect(pro.getByTestId("bk-approve-cancel")).toHaveCount(0);

  await expect(customer.getByText("Cancelled").first()).toBeVisible();
});
