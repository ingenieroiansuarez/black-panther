import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

/**
 * Regressions from the pre-sign-off QA crawl (docs/IMPLEMENTATION_STATUS.md §7): each case is a bug the crawl found that
 * the earlier suites did not catch.
 */
const q = `?sim=${encodeURIComponent(SIM)}`;

async function rpc<T>(actor: string, facet: string, method: string, ...args: unknown[]): Promise<T> {
  const res = await fetch(`${SIM}/v1/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": actor },
    body: JSON.stringify({ facet, method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("every web app hydrates without a React error", async ({ browser }) => {
  for (const base of [APP.customer, APP.partners, APP.professionals, APP.admin]) {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/${q}`);
    await expect(page.getByTestId("sim-mode")).toContainText("Shared simulator");
    await page.waitForLoadState("networkidle");
    expect(errors, base).toEqual([]);
  }
});

test("portals keep Spanish after a reload, and admin never queries as the default role", async ({
  browser,
}) => {
  for (const base of [APP.partners, APP.professionals, APP.admin]) {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${base}/${q}`);
    await page.getByTestId("locale-select").selectOption("es");
    await expect(page.getByText("Saltar al contenido principal")).toBeAttached();
    await page.reload();
    await expect(page.getByTestId("locale-select")).toHaveValue("es");
    await expect(page.getByText("Saltar al contenido principal")).toBeAttached();
  }
  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`${APP.admin}/users${q}`);
  await admin.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
  const refused: string[] = [];
  admin.on("response", (r) => {
    if (r.status() === 403) refused.push(r.url());
  });
  await admin.reload();
  await expect(admin.getByTestId("actor-select")).toHaveValue(ACTOR.orgAdmin);
  await admin.waitForLoadState("networkidle");
  expect(refused).toEqual([]);
});

test.describe("customer at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the help form fits the screen, and every bottom tab is on screen", async ({ page }) => {
    await fetch(`${SIM}/v1/sim/reset`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
      body: JSON.stringify({ seed: 1 }),
    });
    // Long order labels in the help form's select used to widen the page by 170 px.
    await rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["DELIVERY"]);
    await page.goto(`${APP.customer}/support${q}`);
    await expect(page.getByTestId("support-order").locator("option")).not.toHaveCount(1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // Six tabs used to push Help past the right edge (seen on event documents).
    const nav = page.locator(".topnav a");
    await expect(nav).toHaveCount(6);
    for (const link of await nav.all()) {
      const box = (await link.boundingBox())!;
      expect(box.x + box.width, await link.innerText()).toBeLessThanOrEqual(390);
    }
  });
});
