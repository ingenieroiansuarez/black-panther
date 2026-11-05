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

test.describe("partners-web (M5.3a)", () => {
  test("dashboard tiles open the right stage, and the order detail shows its history", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tile-incoming")).toContainText("0");
    await page.getByTestId("sim-demo-delivery").click();
    await expect(page.getByTestId("tile-incoming")).toContainText("1");
    await expect(page.getByTestId("tile-unread")).toContainText("1");
    await shot(page, "partners-dashboard");

    await page.getByTestId("tile-incoming").getByRole("link").click();
    await expect(page).toHaveURL(/stage=incoming/);
    await expect(page.getByTestId("order-filter")).toHaveValue("incoming");
    const card = page.locator("li[data-testid^='order-']").first();
    await card.getByTestId("order-accept").click();
    await expect(page.getByTestId("view-empty")).toBeVisible();
    await page.getByTestId("order-filter").selectOption("preparing");
    await page.locator("li[data-testid^='order-']").first().getByRole("link").first().click();
    await expect(page).toHaveURL(/\/orders\//);
    await expect(page.getByTestId("order-history")).toContainText("Accepted · provider");
    await shot(page, "partners-order-detail");
  });

  test("catalog changes a price and hides a listing; notifications mark read", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-delivery").click();
    await expect(page.getByTestId("tile-unread")).toContainText("1");

    await nav(page, "Catalog");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Catalog");
    const first = page
      .locator("[data-testid^='listing-']")
      .filter({ has: page.getByTestId("listing-price") })
      .first();
    await first.getByTestId("listing-price").fill("0");
    await first.getByTestId("listing-save").click();
    await expect(first.getByText(/Enter a price like 32.00/)).toBeVisible();
    await first.getByTestId("listing-price").fill("41.25");
    await first.getByTestId("listing-save").click();
    await expect(page.getByTestId("toast")).toContainText("Listing updated.");
    // The card re-renders at the new version; toggle only after that, or the stale version is refused.
    await expect(first).toContainText("$41.25");
    await first.getByTestId("listing-toggle").click();
    await expect(first).toContainText("Hidden");
    await shot(page, "partners-catalog");

    await nav(page, "Notifications");
    const n = page.getByTestId("notification").first();
    await expect(n).toHaveAttribute("data-read", "false");
    await page.getByTestId("notify-read-all").click();
    await expect(n).toHaveAttribute("data-read", "true");
  });

  test("events, analytics, team and organization pages render for the store", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-delivery").click();
    await expect(page.getByTestId("tile-incoming")).toContainText("1");

    await nav(page, "Events");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Events you supply");
    await expect(page.getByTestId("view-empty")).toBeVisible();
    await nav(page, "Analytics");
    await expect(page.getByTestId("an-orders")).toContainText("1");
    await shot(page, "partners-analytics");
    await nav(page, "Team");
    await expect(page.getByTestId("team-list")).toContainText("Harbor Cellars");
    await expect(page.getByTestId("team-permissions")).toContainText("Change prices and visibility");
    await nav(page, "Organization");
    await expect(page.getByTestId("org-profile")).toContainText("Harbor Cellars");
  });
});
