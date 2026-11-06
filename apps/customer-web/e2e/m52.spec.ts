import { expect, test } from "@playwright/test";

const ROSE = "Sparkling Rosé, 750 ml";
const CAVA = "Brut Cava, 750 ml";

test.describe("M5.2 customer screens", () => {
  test("SCR-CW-002/003/008: search with filters in the URL, then a provider profile", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("search-link").click();
    await page.getByTestId("search-input").fill("cava");
    await page.getByTestId("search-submit").click();
    await expect(page).toHaveURL(/\/search\?q=cava/);
    const results = page.getByTestId("search-results");
    await expect(results).toContainText(CAVA);
    await expect(results).not.toContainText(ROSE);

    // Nobody types the accent: "rose" finds "Rosé".
    await page.getByTestId("search-input").fill("rose");
    await page.getByTestId("search-submit").click();
    await expect(results).toContainText(ROSE);
    await page.getByTestId("search-input").fill("cava");
    await page.getByTestId("search-submit").click();
    await expect(results).toContainText(CAVA);

    await page.getByTestId("kind-SERVICE").click();
    await expect(page).toHaveURL(/kind=SERVICE/);
    await expect(page.getByTestId("catalog-empty")).toBeVisible();
    await page.getByTestId("kind-all").click();
    await expect(results).toContainText(CAVA);

    await page.getByRole("link", { name: new RegExp(`View details\\s*: ${CAVA}`) }).click();
    await page.getByTestId("provider-link").click();
    const profile = page.getByTestId("provider-profile");
    await expect(profile).toContainText("Harbor Cellars (fictional)");
    await expect(profile.getByTestId("provider-items")).toContainText(ROSE);
  });

  test("SCR-CW-036..041: profile, addresses, wallet, notifications and promotions", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("profile-link").click();
    await expect(page.getByTestId("role-switcher")).toContainText("Customer");

    await page.getByRole("link", { name: "Addresses" }).click();
    await page.getByTestId("addr-save").click();
    await expect(page.getByText("Required").first()).toBeVisible();
    await page.getByTestId("addr-label").fill("Studio");
    await page.getByTestId("addr-line1").fill("100 Test Street");
    await page.getByTestId("addr-zip").fill("92101");
    await page.getByTestId("addr-save").click();
    await expect(page.getByTestId("address-list")).toContainText("Studio");

    await page.goto("/wallet");
    await expect(page.getByTestId("wallet-balance")).toHaveText("$0.00");
    await expect(page.getByTestId("wallet-empty")).toBeVisible();

    await page.goto("/notifications");
    await expect(page.getByTestId("notify-empty")).toBeVisible();

    await page.goto("/promotions");
    await expect(page.getByText("No promotions in the prototype")).toBeVisible();
  });

  test("checkout: an empty demo wallet is refused with its own message and the cart is kept", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.getByTestId("cart-link").click();
    await page.getByTestId("checkout").click();
    await expect(page.getByTestId("wallet-available")).toContainText("$0.00");
    await page.getByTestId("pay-SIM_WALLET").check();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-declined")).toContainText("doesn't cover this total");
    await expect(page.getByTestId("cart-count")).toHaveText("1");
  });
});
