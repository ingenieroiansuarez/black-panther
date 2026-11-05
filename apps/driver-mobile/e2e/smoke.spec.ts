import { expect, test, type Page } from "@playwright/test";

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/screenshots/driver-${name}.png` });
}

/** Plays partners and dispatch from the simulation tools until an offer arrives. */
async function stepUntilOffer(page: Page) {
  for (let i = 0; i < 10 && (await page.getByTestId("offer").count()) === 0; i++) {
    await page.getByTestId("sim-step").click();
    await expect(page.getByTestId("toast")).toBeVisible();
  }
}

test("Expo web build: offer → pickup → simulated recipient check → delivered", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("driver-name")).toHaveText("Driver A");
  await expect(page.getByText("No offers right now")).toBeVisible();
  await shot(page, "empty");

  await page.getByTestId("sim-demo-delivery").click();
  await stepUntilOffer(page);
  await expect(page.getByTestId("offer").first()).toContainText("100 Test Fixture Way");
  await shot(page, "offer");
  await page.getByTestId("offer-accept").first().click();

  await page.getByTestId("job-arrive-pickup").click();
  await page.getByTestId("job-pickup").click();
  await expect(page.getByText("Add a short note about the pickup check")).toBeVisible();
  await page.getByTestId("pickup-note").fill("Sealed, count matches");
  await shot(page, "pickup");
  await page.getByTestId("job-pickup").click();
  await page.getByTestId("job-depart").click();
  await page.getByTestId("job-arrive-dropoff").click();
  await expect(page.getByTestId("verify")).toContainText("Never photograph or record a real ID");
  await shot(page, "verify");
  await page.getByTestId("job-pass").click();
  await expect(page.getByTestId("toast")).toContainText("Delivery completed");

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByTestId("history-item")).toContainText("Delivered");
  await shot(page, "history");
});
