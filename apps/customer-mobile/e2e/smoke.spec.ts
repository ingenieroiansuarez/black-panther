import { expect, test, type Page } from "@playwright/test";

const ROSE = "Sparkling Rosé, 750 ml";
const MIXOLOGIST = "Mixologist, hourly";

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/screenshots/mobile-${name}.png` });
}

const cartTab = (page: Page, n: number) => page.getByRole("tab", { name: `Cart, ${n} items` });

test("Expo web build: browse, partial checkout, tracking", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("What are we celebrating tonight?")).toBeVisible();
  await expect(page.getByRole("button", { name: `Add ${ROSE} to cart` })).toBeVisible();
  await shot(page, "home");

  await page.getByRole("tab", { name: "Delivery" }).click();
  await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
  await expect(cartTab(page, 1)).toBeVisible();
  await page.getByRole("button", { name: "Services", exact: true }).click();
  await page.getByRole("button", { name: `Add ${MIXOLOGIST} to cart` }).click();
  await expect(cartTab(page, 2)).toBeVisible();
  await shot(page, "services");

  await cartTab(page, 2).click();
  await page.getByRole("checkbox", { name: `Include ${MIXOLOGIST} in checkout` }).click();
  await expect(page.getByTestId("cart-subtotal")).toHaveText("$32.00");
  await shot(page, "cart-partial");
  await page.getByTestId("checkout").click();

  await expect(page.getByTestId("checkout-total")).toHaveText("$32.00");
  await shot(page, "checkout");
  await page.getByTestId("place-order").click();
  await expect(page.getByTestId("retained-notice")).toHaveText("1 line(s) stay in your cart for later.");
  await expect(cartTab(page, 1)).toBeVisible();
  await shot(page, "checkout-success");

  await page.getByTestId("view-orders").click();
  await page.getByTestId("order-card").click();
  for (let i = 0; i < 2; i++) await page.getByTestId("order-advance").click();
  await expect(page.getByTestId("order-state")).toContainText("Preparing");
  await shot(page, "order-tracking");
});

test("Expo web build: package wizard quote and AI draft", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("button", { name: "Customize package: Rooftop Night for 30" }).click();
  await page.getByLabel("Date and start time (San Diego)").fill("2027-01-15 20:00");
  await page.getByTestId("wz-next").click();
  await expect(page.getByTestId("wz-items")).toContainText(MIXOLOGIST);
  await shot(page, "wizard-resources");
  await page.getByTestId("wz-next").click();
  await expect(page.getByTestId("wz-total")).toHaveText("$1,156.00");
  await shot(page, "wizard-quote");

  await page.getByRole("tab", { name: "Home" }).click();
  await page.getByTestId("entry-ai").click();
  await page.getByLabel("Describe your event").fill("Backyard birthday for 45 guests on Friday");
  await page.getByTestId("ai-submit").click();
  await expect(page.getByTestId("ai-proposal")).toContainText("45 guests");
  await shot(page, "ai-proposal");
});
