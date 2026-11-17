import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

const ROSE = "Sparkling Rosé, 750 ml";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screenshots/m5-2-${name}.png`, fullPage: true });

let keySeq = 0;
/** One RPC call as a demo actor, for setup steps that earlier browser tests already cover. */
async function rpc<T>(
  actor: string,
  facet: "customer" | "ops",
  method: string,
  ...args: unknown[]
): Promise<T> {
  const res = await fetch(`${SIM}/v1/rpc`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-demo-actor": actor,
      "idempotency-key": `m52-e2e-${Date.now()}-${keySeq++}`,
    },
    body: JSON.stringify({ facet, method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}
const customer = <T>(method: string, ...args: unknown[]) =>
  rpc<T>(ACTOR.customerA, "customer", method, ...args);

async function checkoutCart() {
  const cart = await customer<{ id: string; lines: { id: string }[] }>("getCart");
  const cs = await customer<{ id: string }>(
    "createCheckout",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `m52-create-${Date.now()}`
  );
  return customer<{ orderIds: string[] }>(
    "confirmCheckout",
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `m52-confirm-${Date.now()}`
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

test.beforeEach(async () => {
  await control("/v1/sim/reset", { seed: 1 });
});

test.describe("M5.2 customer flows across apps", () => {
  test("a support credit lands in the wallet, pays an order, and a declined order refunds it as credit", async ({
    browser,
  }) => {
    await customer("addToCart", ITEM.sparkling, 1);
    const first = await checkoutCart();
    const ticket = await customer<{ id: string; version: number }>("openTicket", {
      orderId: first.orderIds[0],
      message: "A bottle arrived broken",
    });
    const assigned = await rpc<{ version: number }>(
      ACTOR.support,
      "ops",
      "assignTicket",
      ticket.id,
      ticket.version
    );
    await rpc(
      ACTOR.support,
      "ops",
      "resolveTicket",
      ticket.id,
      { action: "CREDIT", amountMinor: 3200, note: "Broken in transit" },
      assigned.version
    );

    const page = await open(browser, APP.customer, "/", true);
    const partner = await open(browser, APP.partners);
    await expect(page.getByTestId("notify-count")).toBeVisible();
    await page.getByTestId("notify-link").click();
    const resolved = page.getByTestId("notification").filter({ hasText: "Your help request was resolved" });
    await expect(resolved).toHaveAttribute("data-read", "false");
    await shot(page, "customer-notifications");
    await resolved.click();
    await expect(page.getByTestId("ticket-resolution")).toContainText("A credit of $32.00");

    await page.goto(`${APP.customer}/wallet`);
    await expect(page.getByTestId("wallet-balance")).toHaveText("$32.00");
    await shot(page, "customer-wallet-credit");

    // Pay for a new order with the credit.
    await page.goto(`${APP.customer}/`);
    await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.getByTestId("cart-link").click();
    await page.getByTestId("checkout").click();
    await expect(page.getByTestId("wallet-available")).toContainText("$32.00");
    await page.getByTestId("pay-SIM_WALLET").check();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-success")).toBeVisible();
    await page.goto(`${APP.customer}/wallet`);
    await expect(page.getByTestId("wallet-balance")).toHaveText("$0.00");
    await expect(page.locator("[data-testid='wallet-entry'][data-kind='DEBIT']")).toHaveCount(1);

    // The store declines that order: the money goes back to the wallet, not to a card.
    // Pin the card by the wallet order's id: the partner page may not have received it live yet,
    // and then "the first card" would be the earlier, card-paid order.
    const orders = await customer<{ id: string }[]>("listOrders");
    const walletOrder = orders.find((o) => o.id !== first.orderIds[0])!;
    const card = partner.getByTestId(`order-${walletOrder.id}`);
    await card.getByTestId("order-reject").click();
    await card.getByTestId("order-reject-reason").fill("Closed for inventory");
    await card.getByTestId("order-reject-confirm").click();
    await expect(page.getByTestId("wallet-balance")).toHaveText("$32.00");
    await expect(page.locator("[data-testid='wallet-entry'][data-kind='CREDIT']")).toHaveCount(2);
    await shot(page, "customer-wallet-refund");
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });

  test("an approved item change creates a partner order; the organizer and events team chat live", async ({
    browser,
  }) => {
    const draft = await customer<{ id: string }>(
      "draftEventFromPrompt",
      "Rooftop birthday for 30 guests on Saturday",
      "en"
    );
    await customer("addEventDraftToCart", draft.id);
    await checkoutCart();
    const [event] =
      await customer<{ id: string; details: { items: { referenceId: string; quantity: number }[] } }[]>(
        "listEvents"
      );
    const catalog =
      await customer<{ id: string; kind: string; providerId: string; title: string }[]>("listCatalog");
    const providers = await customer<{ id: string; name: string }[]>("listProviders");
    const harbor = providers.find((p) => p.name.startsWith("Harbor"))!.id;
    const line = event!.details.items.find((i) => {
      const c = catalog.find((x) => x.id === i.referenceId);
      return c?.kind === "PRODUCT" && c.providerId === harbor;
    })!;
    expect(line, "the drafted event has a Harbor product").toBeTruthy();

    const organizer = await open(browser, APP.customer, `/events/${event!.id}`, true);
    const admin = await open(browser, APP.admin, "/events");
    const partner = await open(browser, APP.partners);
    await admin.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
    const partnerOrders = partner.locator("li[data-testid^='order-']");
    await expect(partnerOrders.first()).toBeVisible();
    const before = await partnerOrders.count();

    // The organizer asks for two more of one item, and writes to the team.
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 1");
    await organizer.getByTestId(`rev-qty-${line.referenceId}`).fill(String(line.quantity + 2));
    await organizer.getByTestId("rev-note").fill("Two more bottles");
    await organizer.getByTestId("rev-submit").click();
    await expect(organizer.getByTestId("revision")).toHaveCount(1);
    await organizer.getByTestId("chat-input").fill("Can we start at 7?");
    await organizer.getByTestId("chat-send").click();
    await expect(organizer.getByTestId("chat-ORGANIZER")).toContainText("Can we start at 7?");

    // The org admin approves and answers in the same view.
    const pending = admin.getByTestId("revisions-pending");
    await expect(pending.getByTestId("revision-impact")).toContainText("Items change");
    await pending.getByTestId("revision-approve").click();
    await expect(admin.getByTestId("toast")).toContainText("Change applied");
    const box = admin.getByTestId(`event-${event!.id}`).getByTestId("event-messages");
    await box.locator("summary").click();
    await expect(box.getByTestId("event-msg-ORGANIZER")).toContainText("Can we start at 7?");
    await box.getByTestId("event-reply").fill("Yes, 7 works");
    await box.getByTestId("event-reply-send").click();

    // Live on the organizer's phone: new version, the reply, and the timeline.
    await expect(organizer.getByTestId("event-version")).toHaveText("Version 2");
    await expect(organizer.getByTestId("chat-TEAM")).toContainText("Yes, 7 works");
    await expect(organizer.getByTestId("event-timeline")).toContainText("Change applied");
    await shot(organizer, "organizer-workspace");

    // The extra bottles reach the store as their own order.
    await expect(partnerOrders).toHaveCount(before + 1);
    await expect(partnerOrders.first()).toContainText(
      `2 × ${catalog.find((c) => c.id === line.referenceId)!.title}`
    );
    await shot(partner, "partner-supplementary-order");

    // The quote document follows the new version.
    const quote = await organizer.getByTestId("event-quote").textContent();
    await organizer.getByTestId("event-documents-link").click();
    await expect(organizer.getByTestId("doc-total")).toContainText(quote!.trim());
    expect((await control("/v1/sim/replay")).matchesLive).toBe(true);
  });
});
