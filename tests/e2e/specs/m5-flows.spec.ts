import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

const ROSE = "Sparkling Rosé, 750 ml";
const CAVA = "Brut Cava, 750 ml";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screenshots/m5-${name}.png`, fullPage: true });

let keySeq = 0;
/** The customer's own API calls, for setup steps a previous milestone's browser tests already cover. */
async function customer<T>(method: string, ...args: unknown[]): Promise<T> {
  const res = await fetch(`${SIM}/v1/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-demo-actor": ACTOR.customerA,
      "idempotency-key": `m5-e2e-${Date.now()}-${keySeq++}`,
    },
    body: JSON.stringify({ facet: "customer", method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}

async function checkoutCart() {
  const cart = await customer<{ id: string; lines: { id: string }[] }>("getCart");
  const cs = await customer<{ id: string }>(
    "createCheckout",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `m5-create-${Date.now()}`
  );
  return customer<{ orderIds: string[] }>(
    "confirmCheckout",
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `m5-confirm-${Date.now()}`
  );
}

async function control(path: string, body: unknown = {}) {
  const res = await fetch(`${SIM}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: JSON.stringify(body),
  });
  expect(res.status, path).toBe(200);
  return ((await res.json()) as { data: Record<string, unknown> }).data;
}

async function open(browser: Browser, base: string, path = "/", mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}
  );
  const page = await context.newPage();
  await page.goto(`${base}${path}?sim=${encodeURIComponent(SIM)}`);
  return page;
}

/** Admin portal starts as the first demo actor (the dispatcher); switch to the role under test. */
async function actAs(page: Page, actorId: string) {
  await page.getByTestId("actor-select").selectOption(actorId);
}

test.beforeEach(async () => {
  await control("/v1/sim/reset", { seed: 1 });
});

test.describe("M5.1 flows across apps", () => {
  test("E2E-004: partner reports a short item, the customer approves the substitute live", async ({
    browser,
  }) => {
    const customerPage = await open(browser, APP.customer, "/", true);
    const partner = await open(browser, APP.partners);
    await expect(partner.getByTestId("view-empty")).toBeVisible();

    await customerPage.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(customerPage.getByTestId("cart-count")).toHaveText("1");
    await customerPage.getByTestId("cart-link").click();
    await customerPage.getByTestId("checkout").click();
    await customerPage.getByTestId("place-order").click();
    await expect(customerPage.getByTestId("checkout-success")).toBeVisible();
    await customerPage.getByTestId("view-orders").click();
    await customerPage.getByTestId("order-card").first().click();
    await expect(customerPage.getByTestId("order-detail")).toBeVisible();

    const card = partner.locator("li[data-testid^='order-']").first();
    await card.getByTestId("order-accept").click();
    await card.getByTestId("order-shortage").click();
    await card.getByTestId("shortage-reason").fill("Last case was damaged");
    await card.getByTestId("shortage-send").click();
    await expect(card.getByTestId("order-substitution")).toContainText(`${ROSE} → ${CAVA}`);
    await expect(card.getByTestId("order-prepare")).toHaveCount(0);
    await shot(partner, "partner-shortage-waiting");

    // The customer's open order page shows the proposal without a reload; nothing changed yet.
    const panel = customerPage.getByTestId("substitution");
    await expect(panel.getByTestId("substitution-proposal")).toContainText(CAVA);
    await shot(customerPage, "customer-substitution-proposal");
    await panel.getByTestId("substitution-approve").click();
    await expect(customerPage.getByTestId("order-detail")).toContainText(CAVA);

    await expect(card.getByTestId("order-substitution")).toContainText(`accepted ${CAVA}`);
    await card.getByTestId("order-prepare").click();
    await expect(card).toContainText("Preparing");
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("E2E-007: two changes on one version, the second conflicts and is re-proposed", async ({
    browser,
  }) => {
    const draft = await customer<{ id: string }>(
      "draftEventFromPrompt",
      "Rooftop birthday for 30 guests on Saturday",
      "en"
    );
    await customer("addEventDraftToCart", draft.id);
    await checkoutCart();

    const organizer = await open(browser, APP.customer, "/events", true);
    const admin = await open(browser, APP.admin, "/events");
    await actAs(admin, ACTOR.orgAdmin);

    await organizer.getByTestId("my-event").first().click();
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 1");
    await organizer.getByTestId("event-task").first().check();
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 1");

    // First change from the workspace form.
    await organizer.getByTestId("rev-guests").fill("40");
    await organizer.getByTestId("rev-note").fill("Ten more friends");
    await organizer.getByTestId("rev-submit").click();
    await expect(organizer.getByTestId("revision")).toHaveCount(1);

    // A second change on the same version (as from another device).
    const [event] = await customer<{ id: string; details: { durationHours: number } }[]>("listEvents");
    await customer("proposeEventRevision", event!.id, {
      baseVersion: 1,
      details: {
        ...(await customer<{ details: object }>("getEvent", event!.id)).details,
        durationHours: event!.details.durationHours + 1,
      },
      note: "Stay an hour more",
    });
    await expect(organizer.getByTestId("revision")).toHaveCount(2);

    const pending = admin.getByTestId("revisions-pending");
    await expect(pending.locator("li[data-testid^='revision-']")).toHaveCount(2);
    await shot(admin, "admin-revision-impact");
    await pending
      .locator("li[data-testid^='revision-']", { hasText: "Guests +10" })
      .getByTestId("revision-approve")
      .click();
    await expect(admin.getByTestId("toast")).toContainText("Change applied");
    await pending
      .locator("li[data-testid^='revision-']", { hasText: "Hours +1" })
      .getByTestId("revision-approve")
      .click();
    await expect(admin.getByTestId("toast")).toContainText("must re-propose");

    // The organizer sees the applied change and the conflict live, then rebases.
    await expect(organizer.getByTestId("event-guests")).toHaveText("40");
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 2");
    await expect(organizer.locator("[data-state='CONFLICT']")).toBeVisible();
    await shot(organizer, "organizer-conflict");
    await organizer.getByTestId("revision-rebase").click();
    await expect(organizer.locator("[data-state='REVIEWING']")).toHaveCount(1);

    await pending
      .locator("li[data-testid^='revision-']", { hasText: "Hours +1" })
      .getByTestId("revision-approve")
      .click();
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 3");
    await expect(organizer.getByTestId("event-guests")).toHaveText("40");
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("E2E-009: Panther AI triages, a support agent replies and issues a capped simulated credit", async ({
    browser,
  }) => {
    await customer("addToCart", ITEM.sparkling, 1);
    const done = await checkoutCart();
    const orderId = done.orderIds[0]!;

    const customerPage = await open(browser, APP.customer, "/support", true);
    const admin = await open(browser, APP.admin, "/support");
    await actAs(admin, ACTOR.support);
    await expect(admin.getByTestId("view-empty")).toBeVisible();

    await customerPage.getByTestId("support-order").selectOption(orderId);
    await customerPage.getByTestId("support-submit").click();
    await expect(customerPage.getByText("Required")).toBeVisible();
    await customerPage.getByTestId("support-message").fill("A bottle arrived broken");
    await customerPage.getByTestId("support-submit").click();
    await expect(customerPage.getByTestId("ticket-detail")).toBeVisible();
    await expect(customerPage.getByTestId("msg-AI")).toContainText("needs a person");
    await expect(customerPage.getByTestId("msg-AI")).toContainText("can't issue refunds or credits");
    const ticketId = customerPage.url().split("/support/")[1]!.split("?")[0]!;

    await admin.getByTestId(`ticket-${ticketId}`).click();
    const detail = admin.getByTestId("ticket-detail");
    await detail.getByTestId("ticket-assign").click();
    await detail.getByTestId("ticket-reply").fill("So sorry. Is the rest of the order fine?");
    await detail.getByTestId("ticket-reply-send").click();
    await expect(customerPage.getByTestId("msg-AGENT")).toContainText("So sorry");

    await detail.getByTestId("ticket-action").selectOption("CREDIT");
    await detail.getByTestId("ticket-amount").fill("500.00");
    await detail.getByTestId("ticket-note").fill("Broken in transit");
    await detail.getByTestId("ticket-resolve").click();
    await expect(detail.getByText(/Enter an amount like 32.00/)).toBeVisible();
    await detail.getByTestId("ticket-amount").fill("10.00");
    await detail.getByTestId("ticket-resolve").click();
    await expect(detail.getByTestId("ticket-resolution")).toContainText("$10.00");
    await shot(admin, "support-resolved");

    await expect(customerPage.getByTestId("ticket-resolution")).toContainText("A credit of $10.00");
    await shot(customerPage, "customer-ticket-resolved");
    await customerPage.getByTestId("ticket-close").click();
    await expect(customerPage.getByTestId("ticket-closed")).toBeVisible();
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });
});
