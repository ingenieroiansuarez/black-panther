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

test.describe("professionals-web (M5.3a)", () => {
  test("dashboard, calendar and booking detail follow a new request", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tile-requests")).toContainText("0");
    await page.getByTestId("sim-demo-booking").click();
    await expect(page.getByTestId("tile-requests")).toContainText("1");
    await expect(page.getByTestId("tile-unread")).toContainText("1");
    await shot(page, "pros-dashboard");

    await nav(page, "Calendar");
    await expect(page.getByTestId("calendar-day")).toHaveCount(1);
    await page
      .getByTestId("calendar")
      .locator("[data-testid^='booking-']")
      .first()
      .getByRole("link")
      .first()
      .click();
    await expect(page).toHaveURL(/\/bookings\//);
    await expect(page.getByTestId("booking-detail")).toContainText("Awaiting answer");
    await page.getByTestId("bk-accept").click();
    await expect(page.getByTestId("booking-detail")).toContainText("Confirmed");
    await shot(page, "pros-booking-detail");
  });

  test("services, notifications, team and profile render for the professional", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-booking").click();
    await expect(page.getByTestId("tile-unread")).toContainText("1");

    await nav(page, "Services");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your services");
    await expect(
      page
        .locator("[data-testid^='listing-']")
        .filter({ has: page.getByTestId("listing-price") })
        .first()
    ).toBeVisible();
    await shot(page, "pros-services");
    await nav(page, "Notifications");
    await page.getByTestId("notify-read-all").click();
    await expect(page.getByTestId("notification").first()).toHaveAttribute("data-read", "true");
    await nav(page, "Team");
    await expect(page.getByTestId("team-permissions")).toBeVisible();
    await nav(page, "Profile");
    await expect(page.getByTestId("org-profile")).toBeVisible();
    await nav(page, "Events");
    await expect(page.getByTestId("view-empty")).toBeVisible();
  });
});
