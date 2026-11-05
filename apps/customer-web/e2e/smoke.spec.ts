import { expect, test } from "@playwright/test";

test.describe("customer-web smoke (M1)", () => {
  test("home exposes Delivery, Services, Events and Panther AI entry points", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What are we celebrating tonight?");
    await expect(page.getByRole("note")).toContainText("simulated");
    for (const key of ["delivery", "services", "events", "ai"]) {
      await expect(page.getByTestId(`entry-${key}`)).toBeVisible();
    }
    await page.screenshot({
      path: `test-results/screenshots/home-${test.info().project.name}.png`,
      fullPage: true,
    });
  });

  test("every entry point navigates to a real page", async ({ page }) => {
    const targets = [
      ["delivery", "/delivery", "Delivery"],
      ["services", "/services", "Book a professional"],
      ["events", "/events", "Plan an event"],
      ["ai", "/ai", "Panther AI"],
    ] as const;
    for (const [key, path, heading] of targets) {
      await page.goto("/");
      await page.getByTestId(`entry-${key}`).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
    }
  });

  test("add to cart is an observable action and the cart shows the line", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("cart-count")).toHaveText("0");
    await page.getByRole("button", { name: "Add Sparkling Rosé, 750 ml to cart" }).click();
    await expect(page.getByTestId("toast")).toContainText("Sparkling Rosé, 750 ml added to cart");
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.getByTestId("cart-link").click();
    await expect(page).toHaveURL("/cart");
    await expect(page.getByTestId("cart-subtotal")).toHaveText("$32.00");
    await page.getByRole("button", { name: "Increase quantity of Sparkling Rosé, 750 ml" }).click();
    await expect(page.getByTestId("cart-subtotal")).toHaveText("$64.00");
    await page.getByTestId("checkout").click();
    await expect(page.getByRole("dialog", { name: "Checkout preview" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("demo cart survives a page reload", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Add Sparkling Rosé, 750 ml to cart" }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.reload();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
  });

  test("Panther AI validates input, drafts a proposal and needs explicit approval", async ({ page }) => {
    await page.goto("/ai");
    await page.getByTestId("ai-submit").click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "Tell Panther a little about your event first."
    );
    await page.getByTestId("ai-prompt").fill("Rooftop birthday for 30 on Saturday");
    await page.getByTestId("ai-submit").click();
    const proposal = page.getByTestId("ai-proposal");
    await expect(proposal).toBeVisible();
    await expect(page.getByTestId("cart-count")).toHaveText("0");
    await proposal.getByRole("button", { name: "Approve" }).click();
    await expect(proposal.getByRole("status")).toContainText("Approved");
    await expect(page.getByTestId("cart-count")).toHaveText("17");
  });

  test("language switch to Spanish changes copy", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("locale-select").selectOption("es");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("¿Qué celebramos esta noche?");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
  });

  test("empty cart shows an empty state with a way forward", async ({ page }) => {
    await page.goto("/cart");
    await expect(page.getByTestId("cart-empty")).toBeVisible();
    await page.getByRole("link", { name: "Browse delivery" }).click();
    await expect(page).toHaveURL("/delivery");
  });

  test("out-of-stock products show a status instead of a dead button", async ({ page }) => {
    await page.goto("/delivery");
    const card = page.getByTestId("item-c0000000-0000-4000-8000-000000000105");
    await expect(card).toContainText("Out of stock");
    await expect(card.getByRole("button")).toHaveCount(0);
  });
});
