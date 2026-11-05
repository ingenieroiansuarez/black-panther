import { expect, test, type Page } from "@playwright/test";

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/screenshots/${name}-${test.info().project.name}.png`,
    fullPage: true,
  });

test.describe("partners-web (M3)", () => {
  test("empty queue, then a demo order is accepted, prepared and handed to dispatch", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Incoming orders");
    await expect(page.getByTestId("view-empty")).toBeVisible();
    await expect(page.getByTestId("actor-select")).toHaveValue(/0002$/);
    await shot(page, "partners-empty");

    await page.getByTestId("sim-demo-delivery").click();
    const card = page.locator("li[data-testid^='order-']").first();
    await expect(card).toContainText("Created");
    await shot(page, "partners-new-order");
    await card.getByTestId("order-accept").click();
    await card.getByTestId("order-prepare").click();
    await card.getByTestId("order-ready").click();
    await expect(card.getByTestId("order-delivery")).toHaveText("Delivery: Waiting for a driver");
    await shot(page, "partners-ready");
  });

  test("rejection needs a reason, and each partner only sees its own orders", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-delivery").click();
    const harbor = page.locator("li[data-testid^='order-']");
    await expect(harbor).toHaveCount(1);
    await harbor.getByTestId("order-reject").click();
    await harbor.getByTestId("order-reject-confirm").click();
    await expect(page.getByText("A reason is required")).toBeVisible();
    await harbor.getByTestId("order-reject-reason").fill("Out of chilled stock");
    await harbor.getByTestId("order-reject-confirm").click();
    await expect(page.getByTestId("view-empty")).toBeVisible();

    await page
      .getByTestId("actor-select")
      .selectOption({ label: "Partner Store 2 · Gaslamp Mixers · Partner staff" });
    await expect(page.locator("li[data-testid^='order-']")).toHaveCount(1);
    await expect(page.locator("li[data-testid^='order-']")).toContainText("Clear Ice Cubes");
  });

  test("inventory validates and saves a count", async ({ page }) => {
    await page.goto("/inventory");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inventory");
    const row = page
      .locator("[data-testid^='inv-']")
      .filter({ has: page.getByTestId("inv-input") })
      .first();
    await row.getByTestId("inv-input").fill("abc");
    await row.getByTestId("inv-save").click();
    await expect(row.getByText("Enter a whole number from 0 to 9999")).toBeVisible();
    await row.getByTestId("inv-input").fill("12");
    await row.getByTestId("inv-save").click();
    await expect(page.getByTestId("toast")).toContainText("Stock updated");
    await expect(row.getByTestId("inv-onhand")).toHaveText("12");
    await shot(page, "partners-inventory");
  });

  test("a timed-out request shows an honest error and changes nothing", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("view-empty")).toBeVisible();
    await page.getByTestId("sim-fault").click();
    await page.getByTestId("sim-demo-delivery").click();
    await expect(page.getByTestId("toast")).toContainText("didn't respond");
    await expect(page.getByTestId("view-empty")).toBeVisible();
  });
});
