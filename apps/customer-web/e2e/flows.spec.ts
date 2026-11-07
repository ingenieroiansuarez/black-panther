import { expect, test, type Page } from "@playwright/test";

const ROSE = "Sparkling Rosé, 750 ml";
const ICE = "Clear Ice Cubes, 10 lb";
const MIXOLOGIST = "Mixologist, hourly";
const FUTURE = "2027-01-15T20:00";

async function add(page: Page, title: string, count: number) {
  await page.getByRole("button", { name: `Add ${title} to cart` }).click();
  await expect(page.getByTestId("cart-count")).toHaveText(String(count));
}

async function fillCart(page: Page) {
  await page.goto("/");
  await add(page, ROSE, 1);
  await add(page, ICE, 2);
  await add(page, MIXOLOGIST, 3);
}

async function openSim(page: Page) {
  const panel = page.getByTestId("sim-panel");
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open)))
    await panel.locator("summary").click();
}

async function shot(page: Page, name: string) {
  await page.screenshot({
    path: `test-results/screenshots/${name}-${test.info().project.name}.png`,
    fullPage: true,
  });
}

test.describe("M2 customer flows", () => {
  test("FLOW-001 / E2E-003: partial checkout keeps unselected lines, orders track to delivered", async ({
    page,
  }) => {
    await fillCart(page);
    await page.getByTestId("cart-link").click();
    await page.getByRole("checkbox", { name: `Include ${MIXOLOGIST} in checkout` }).uncheck();
    await expect(page.getByTestId("checkout")).toHaveText("Check out 2 selected");
    await expect(page.getByTestId("cart-subtotal")).toHaveText("$41.00");
    await shot(page, "cart-partial");
    await page.getByTestId("checkout").click();

    await expect(page.getByTestId("checkout-page")).toBeVisible();
    await expect(page.getByTestId("checkout-total")).toHaveText("$41.00");
    await expect(page.getByText("1 line(s) stay in your cart for later.")).toBeVisible();

    // Address validation, then a new test address
    await page.getByTestId("add-address").click();
    const form = page.getByTestId("address-form");
    await form.getByLabel("Label").fill("Studio");
    await form.getByLabel("Street address").fill("200 Fixture Ave");
    await form.getByLabel("ZIP code").fill("12");
    await form.getByRole("button", { name: "Save address" }).click();
    await expect(form.getByText("Enter a 5-digit ZIP code")).toBeVisible();
    await form.getByLabel("ZIP code").fill("92103");
    await form.getByRole("button", { name: "Save address" }).click();
    await expect(page.getByRole("radio", { name: /Studio/ })).toBeChecked();

    // Scheduled time validation
    await page.getByTestId("when-scheduled").check();
    await page.getByTestId("schedule-input").fill("2020-01-01T10:00");
    await page.getByTestId("place-order").click();
    await expect(page.getByText("Pick a time in the future")).toBeVisible();
    await page.getByTestId("schedule-input").fill(FUTURE);
    await shot(page, "checkout");
    await page.getByTestId("place-order").click();

    await expect(page.getByTestId("checkout-success")).toBeVisible();
    await expect(page.getByTestId("retained-notice")).toHaveText("1 line(s) stay in your cart for later.");
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await shot(page, "checkout-success");

    await page.getByTestId("view-orders").click();
    await expect(page.getByTestId("order-card")).toHaveCount(2);
    await page.getByTestId("order-card").first().click();
    const detail = page.getByTestId("order-detail");
    await expect(detail.getByText("Created", { exact: true }).first()).toBeVisible();
    for (let i = 0; i < 5; i++) await page.getByTestId("order-advance").click();
    await expect(detail.locator(".bp-badge").first()).toHaveText(/Delivered/);
    await expect(page.getByTestId("order-cancel")).toHaveCount(0);
    await expect(page.locator(".timeline__step.is-done")).toHaveCount(6);
    await shot(page, "order-tracking");
  });

  test("ADR-027 rule 4: a service order reads as a booking, not a delivery", async ({ page }) => {
    await page.goto("/");
    await add(page, MIXOLOGIST, 1);
    await page.getByTestId("cart-link").click();
    await expect(page.getByText("Hours", { exact: true })).toBeVisible();
    await page.getByTestId("checkout").click();
    await expect(page.getByRole("heading", { name: "Service address" })).toBeVisible();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-success")).toBeVisible();

    await page.getByTestId("view-orders").click();
    const card = page.getByTestId("order-card");
    await expect(card).toContainText("Requested");
    await expect(card).toContainText("1 hour(s)");
    await card.click();
    const bookings = page.getByTestId("order-bookings");
    await expect(bookings).toContainText("Your booking");
    await expect(bookings).toContainText("Awaiting answer");
    await expect(page.getByText(/^Service at:/)).toBeVisible();
    await expect(page.getByTestId("tracking")).toHaveCount(0);
    await expect(page.getByTestId("order-timeline")).not.toContainText("On the way");
    await page.getByTestId("order-advance").click();
    await expect(bookings).toContainText("Confirmed");
    await shot(page, "service-booking");
  });

  test("E2E-010: declined payment changes nothing; retry with another method succeeds", async ({ page }) => {
    await fillCart(page);
    await page.getByTestId("cart-link").click();
    await page.getByTestId("checkout").click();
    await page.getByTestId("pay-SIM_CARD_DECLINE").check();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-declined")).toContainText("declined");
    await expect(page.getByTestId("cart-count")).toHaveText("3");
    await page.getByRole("button", { name: "Try another payment method" }).click();
    await page.getByTestId("pay-SIM_CARD_OK").check();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-success")).toBeVisible();
    await expect(page.getByTestId("cart-count")).toHaveText("0");
    await page.goto("/orders");
    await expect(page.getByTestId("order-card")).toHaveCount(3);
  });

  test("stock drops mid-checkout: customer must choose, then checkout completes", async ({ page }) => {
    await page.goto("/");
    await add(page, ROSE, 1);
    await page.getByTestId("cart-link").click();
    await page.getByRole("button", { name: `Increase quantity of ${ROSE}` }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("2");
    await openSim(page);
    await page.getByTestId("sim-stock-drop").click();
    await page.getByTestId("checkout").click();
    const issues = page.getByTestId("checkout-issues");
    await expect(issues).toContainText(`${ROSE}: only 1 left (you asked for 2)`);
    await expect(page.getByTestId("place-order")).toHaveCount(0);
    await shot(page, "checkout-issue");
    await issues.getByRole("button", { name: "Use 1" }).click();
    await expect(issues).toHaveCount(0);
    await expect(page.getByTestId("checkout-total")).toHaveText("$32.00");
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-success")).toBeVisible();
  });

  test("E2E-010: injected timeout shows an error and nothing changes until retry", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: `Add ${ICE} to cart` })).toBeVisible();
    await openSim(page);
    await page.getByTestId("sim-timeout").click();
    await expect(page.getByTestId("toast")).toContainText("Simulation updated");
    await page.getByRole("button", { name: `Add ${ICE} to cart` }).click();
    await expect(page.getByTestId("toast")).toContainText("didn't respond");
    await expect(page.getByTestId("cart-count")).toHaveText("0");
    await add(page, ICE, 1);
  });

  test("order cancellation is state-gated and simulated provider confirms it", async ({ page }) => {
    await page.goto("/");
    await add(page, ICE, 1);
    await page.getByTestId("cart-link").click();
    await page.getByTestId("checkout").click();
    await page.getByTestId("place-order").click();
    await page.getByTestId("view-orders").click();
    await page.getByTestId("order-card").click();
    await page.getByTestId("order-cancel").click();
    await expect(page.getByTestId("order-detail").locator(".bp-badge").first()).toHaveText(
      /Cancellation requested/
    );
    await page.getByTestId("order-advance").click();
    await expect(page.getByTestId("order-detail").locator(".bp-badge").first()).toHaveText(/Cancelled/);
  });

  test("FLOW-002 / E2E-006: package → wizard with validation → quote → cart", async ({ page }) => {
    await page.goto("/events");
    await page.getByRole("button", { name: "Customize package: Rooftop Night for 30" }).click();
    await expect(page.getByTestId("event-wizard")).toBeVisible();
    await expect(page.getByTestId("wz-guests")).toHaveValue("30");
    await page.getByTestId("wz-next").click();
    await expect(page.getByText("Required").first()).toBeVisible();
    await page.getByTestId("wz-date").fill(FUTURE);
    await page.getByTestId("wz-next").click();
    await expect(page.getByTestId("wz-items")).toContainText(MIXOLOGIST);
    await shot(page, "wizard-resources");
    await page.getByTestId("wz-next").click();
    await expect(page.getByTestId("wz-quote")).toBeVisible();
    // 4h mixologist 300 + 6 rosé 192 + 3 ice 27 + 2 tonic 37 + 4h DJ 600
    await expect(page.getByTestId("wz-total")).toHaveText("$1,156.00");
    await shot(page, "wizard-quote");
    await page.getByTestId("wz-add").click();
    await expect(page).toHaveURL("/cart");
    await expect(page.getByTestId("cart-count")).toHaveText("19");
  });

  test("FLOW-003: AI draft → explicit approval → review in planner", async ({ page }) => {
    await page.goto("/ai");
    await page.getByTestId("ai-prompt").fill("Backyard birthday for 45 guests on Friday");
    await page.getByTestId("ai-submit").click();
    const proposal = page.getByTestId("ai-proposal");
    await expect(proposal).toContainText("45 guests");
    await expect(proposal).toContainText("1 bartender per 40 guests");
    await shot(page, "ai-proposal");
    await proposal.getByRole("button", { name: "Approve and review in planner" }).click();
    await expect(page.getByTestId("from-ai")).toBeVisible();
    await expect(page.getByTestId("wz-guests")).toHaveValue("45");
    await expect(page.getByTestId("wz-venue")).toHaveValue("Backyard");
    await page.getByTestId("wz-next").click();
    await expect(page.getByTestId("wz-items")).toBeVisible();
    await expect(page.getByTestId("cart-count")).toHaveText("0");
  });

  test("item detail shows availability and adds the chosen quantity", async ({ page }) => {
    await page.goto("/delivery");
    await page.getByRole("link", { name: /View details\s*: Reserve Tequila Añejo/ }).click();
    await expect(page.getByTestId("item-detail")).toContainText("6 available");
    for (let i = 0; i < 5; i++) {
      await page.getByRole("button", { name: "Increase quantity of Reserve Tequila Añejo" }).click();
    }
    await expect(page.getByTestId("detail-qty")).toHaveText("6");
    await expect(
      page.getByRole("button", { name: "Increase quantity of Reserve Tequila Añejo" })
    ).toBeDisabled();
    await page.getByTestId("detail-add").click();
    await expect(page.getByTestId("cart-count")).toHaveText("6");
  });
});
