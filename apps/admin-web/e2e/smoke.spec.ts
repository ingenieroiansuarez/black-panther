import { expect, test, type Page } from "@playwright/test";

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/screenshots/${name}-${test.info().project.name}.png`,
    fullPage: true,
  });

/** Plays other actors (partners, professionals, drivers) until `until` holds or they run out of steps. */
async function stepUntil(page: Page, until: () => Promise<boolean>, max = 15) {
  for (let i = 0; i < max && !(await until()); i++) {
    await page.getByTestId("sim-step").click();
    await expect(page.getByTestId("sim-step")).toBeEnabled();
  }
}

test.describe("admin-web Control Center (M3)", () => {
  test("cross-app storyboard: order → partner prep → dispatch → driver → delivered, in the journal", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Operations overview");
    await expect(page.getByTestId("stat-open")).toHaveText("0");
    await page.getByTestId("sim-demo-delivery").click();
    await expect(page.getByTestId("stat-open")).toHaveText("2");

    await stepUntil(page, async () => (await page.getByTestId("stat-unassigned").textContent()) === "2");
    await expect(page.getByTestId("stat-unassigned")).toHaveText("2");
    await shot(page, "admin-overview");

    await page.getByRole("link", { name: "Dispatch" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dispatch board");
    const first = page.locator("[data-testid^='delivery-']").first();
    await first.getByTestId("dsp-offer").click();
    await expect(first.getByTestId("dsp-current")).toHaveText("Offered to Driver A");
    await shot(page, "admin-dispatch");

    await stepUntil(page, async () => (await first.textContent())?.includes("Delivered") ?? false);
    await expect(first).toContainText("Delivered");

    await page.getByRole("link", { name: "Event journal" }).click();
    const journal = page.getByTestId("journal");
    for (const e of [
      "order.created",
      "order.accepted",
      "delivery.offered",
      "delivery.assigned",
      "delivery.delivered",
      "order.fulfilled",
    ]) {
      await expect(journal).toContainText(e);
    }
    await shot(page, "admin-journal");

    await page.getByRole("link", { name: "Orders" }).click();
    await expect(page.getByTestId("orders-board")).toContainText("Delivered");
  });

  test("support agent sees dispatch read-only", async ({ page }) => {
    await page.goto("/dispatch");
    await page.getByTestId("sim-demo-delivery").click();
    await stepUntil(page, async () => (await page.locator("[data-testid^='delivery-']").count()) === 2);
    await expect(page.getByTestId("dsp-offer").first()).toBeVisible();
    await page.getByTestId("actor-select").selectOption({ label: "Support Agent · Support agent" });
    await expect(page.locator("[data-testid^='delivery-']")).toHaveCount(2);
    await expect(page.getByTestId("dsp-offer")).toHaveCount(0);
    await expect(page.getByTestId("drivers")).toHaveCount(0);
  });
});
