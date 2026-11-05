import { expect, test } from "@playwright/test";

test("Expo web build: delivery summary, profile, permissions and help (M5.3b)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("driver-name")).toHaveText("Driver A");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("summary-delivered")).toHaveText("Delivered: 0");
  await expect(page.getByTestId("earnings")).toContainText("Pay is not calculated");
  await page.getByTestId("tab-profile").click();
  await expect(page.getByTestId("profile-status")).toContainText("You are online");
  await expect(page.getByTestId("profile-permissions")).toContainText("Run deliveries");
  await page.screenshot({ path: "test-results/screenshots/driver-profile.png" });
  await page.getByTestId("profile-language").click();
  await expect(page.getByText("Perfil y ajustes")).toBeVisible();
});
