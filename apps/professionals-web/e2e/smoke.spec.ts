import { expect, test, type Page } from "@playwright/test";

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/screenshots/${name}-${test.info().project.name}.png`,
    fullPage: true,
  });

test.describe("professionals-web (M3)", () => {
  test("manual confirmation, double-booking refusal, decline reason and the service run", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking requests");
    await expect(page.getByTestId("view-empty")).toBeVisible();
    await shot(page, "pros-empty");

    await page.getByTestId("sim-demo-booking").click();
    await expect(page.getByTestId("bk-requests").locator("[data-testid^='booking-']")).toHaveCount(1);
    await page.getByTestId("sim-demo-booking").click();
    const requests = page.getByTestId("bk-requests").locator("[data-testid^='booking-']");
    await expect(requests).toHaveCount(2);
    await shot(page, "pros-requests");

    await requests.first().getByTestId("bk-accept").click();
    await expect(page.getByTestId("bk-upcoming").locator("[data-testid^='booking-']")).toHaveCount(1);
    // Same window: the adapter refuses the double booking.
    await page.getByTestId("bk-requests").getByTestId("bk-accept").click();
    await expect(page.getByTestId("toast")).toContainText("overlaps another confirmed booking");
    await page.getByTestId("bk-requests").getByTestId("bk-decline").click();
    await page.getByTestId("bk-decline-confirm").click();
    await expect(page.getByText("A reason is required")).toBeVisible();
    await page.getByTestId("bk-decline-reason").fill("Already booked that night");
    await page.getByTestId("bk-decline-confirm").click();
    await expect(page.getByTestId("bk-history")).toContainText("Declined");

    const job = page.getByTestId("bk-upcoming");
    await job.getByTestId("bk-checkin").click();
    await job.getByTestId("bk-start").click();
    await expect(job).toContainText("In progress");
    await shot(page, "pros-in-progress");
    await job.getByTestId("bk-complete").click();
    await expect(page.getByTestId("bk-history")).toContainText("Completed");
  });

  test("an unanswered request expires when the virtual clock passes its start", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sim-demo-booking").click();
    await expect(page.getByTestId("bk-requests")).toContainText("Awaiting answer");
    for (let i = 0; i < 3; i++) {
      await page.getByTestId("sim-advance").click();
      await expect(page.getByTestId("toast")).toContainText("Simulation updated");
    }
    await expect(page.getByTestId("bk-history")).toContainText("Expired");
    await expect(page.getByTestId("bk-requests")).toContainText("No requests waiting");
  });
});
