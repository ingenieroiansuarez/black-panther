import { ACTOR, ITEM } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/screenshots/${name}-${test.info().project.name}.png`,
    fullPage: true,
  });

const nav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Portal navigation" })
    .getByRole("link", { name, exact: true })
    .click();

test.describe("admin-web (M5.3b)", () => {
  test("dispatcher hears about a delivery that needs a driver and sees the drivers", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-delivery").click();
    for (let i = 0; i < 15; i++) {
      if ((await page.getByTestId("stat-unassigned").textContent()) !== "0") break;
      await page.getByTestId("sim-step").click();
      await expect(page.getByTestId("sim-step")).toBeEnabled();
    }
    await nav(page, "Notifications");
    const n = page.getByTestId("notification").filter({ hasText: "needs a driver" }).first();
    await expect(n).toHaveAttribute("data-read", "false");
    await shot(page, "admin-notifications");
    await n.getByRole("link").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dispatch board");

    await nav(page, "Drivers");
    await expect(page.getByTestId("drivers-list")).toContainText("Driver A");
    await page.getByTestId(`driver-${ACTOR.driverA}`).getByRole("link").click();
    await expect(page.getByTestId("driver-detail")).toBeVisible();
    await nav(page, "Partners");
    await expect(page.getByTestId("view-forbidden")).toBeVisible();
  });

  test("org admin moderates a listing and reads partners, users, metrics, system and scenarios", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
    await nav(page, "Partners");
    await page
      .getByTestId("partners-list")
      .getByRole("link", { name: /Harbor Cellars/ })
      .click();
    await expect(page.getByTestId("partner-team")).toContainText("Harbor Cellars");
    const card = page.getByTestId(`listing-${ITEM.sparkling}`);
    await expect(card.getByTestId("listing-price")).toHaveCount(0);
    await card.getByTestId("listing-toggle").click();
    await expect(page.getByTestId("toast")).toContainText("Listing updated.");
    await expect(card).toContainText("Hidden");
    await shot(page, "admin-partner-detail");

    await nav(page, "Users");
    await page.getByTestId("user-filter").selectOption("DRIVER");
    await expect(page.getByTestId("user-row")).toHaveCount(2);
    await page.getByTestId("user-row").first().getByRole("link").click();
    await expect(page.getByTestId("user-permissions")).toContainText("Run deliveries");

    await nav(page, "Metrics");
    await expect(page.getByTestId("m-orders")).toHaveText("0");
    await nav(page, "System");
    await expect(page.getByTestId("integrations")).toContainText("Not connected");
    await shot(page, "admin-system");
    await nav(page, "Scenarios");
    await expect(page.getByTestId("scenarios-local")).toContainText("pnpm dev:sim");
    await nav(page, "Profile");
    await expect(page.getByTestId("profile-permissions")).toContainText("Hide or show any listing");
  });
});
