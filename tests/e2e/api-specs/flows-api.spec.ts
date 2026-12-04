import { ACTOR, ITEM } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, API, PARTNERS, WEB } from "../playwright.api.config";
import { checkoutCart, expectJournaled, quiet, resetWorld, restWorld, shot, signedIn } from "./helpers";

/**
 * M6.6c2: the cross-app flows of M4 and M5 (specs/shared-world, m5-flows, m52-flows, m53a-flows,
 * m53b-flows, security) on the production API. Each person signs in to their own app; setup steps an
 * earlier suite already covers in a browser go straight through the REST client. Where the simulator
 * suites check that replay matches the live state, these check the journal (helpers.expectJournaled).
 */
const ROSE = "Sparkling Rosé, 750 ml";
const CAVA = "Brut Cava, 750 ml";
const ICE = "Clear Ice Cubes, 10 lb";

let api: ReturnType<typeof restWorld>;
test.beforeEach(async () => {
  await resetWorld();
  api = restWorld();
});

/** Places Customer A's cart from the browser, as in the earlier suites. */
async function placeFromCart(page: Page) {
  await page.getByTestId("cart-link").click();
  await page.getByTestId("checkout").click();
  await page.getByTestId("place-order").click();
  await expect(page.getByTestId("checkout-success")).toBeVisible();
}

test.describe("M4 shared world on the API", () => {
  test("a lost checkout response is retried with the same key: one order, not two", async ({ browser }) => {
    const customer = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
    let dropped = 0;
    // The first confirm reaches the server, but the browser never sees the answer.
    await customer.route(`${API}/v1/checkout/sessions/*/confirm`, async (route) => {
      if (dropped === 0) {
        dropped++;
        await route.fetch();
        return route.abort("connectionreset");
      }
      return route.continue();
    });

    await customer.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(customer.getByTestId("cart-count")).toHaveText("1");
    await placeFromCart(customer);
    expect(dropped).toBe(1);

    await expect(partner.locator("li[data-testid^='order-']")).toHaveCount(1);
    expect(await api.listOrders()).toHaveLength(1);
    await customer.goto(`${WEB}/orders`);
    await expect(customer.getByTestId("order-card")).toHaveCount(1);
    await shot(customer, "dedupe-one-order");
  });

  test("an injected timeout fails one app's request, changes nothing anywhere, then retry succeeds", async ({
    browser,
  }) => {
    const customer = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
    await expect(customer.getByRole("button", { name: `Add ${ICE} to cart` })).toBeVisible();
    await expect(partner.getByTestId("view-empty")).toBeVisible();
    await Promise.all([quiet(customer, 600), quiet(partner, 600)]);

    const before = { cart: (await api.getCart()).lines.length, orders: (await api.listOrders()).length };
    await api.ops(ACTOR.orgAdmin).sim.injectFault("NEXT_REQUEST_TIMEOUT");
    await customer.getByRole("button", { name: `Add ${ICE} to cart` }).click();
    await expect(customer.getByTestId("toast")).toContainText("didn't respond");
    await expect(customer.getByTestId("cart-count")).toHaveText("0");
    expect({ cart: (await api.getCart()).lines.length, orders: (await api.listOrders()).length }).toEqual(
      before
    );
    await shot(customer, "fault-timeout");

    // The partner app is unaffected and keeps working on the same record.
    await partner.getByTestId("sim-demo-delivery").click();
    await expect(partner.locator("li[data-testid^='order-']")).toHaveCount(1);

    await customer.getByRole("button", { name: `Add ${ICE} to cart` }).click();
    await expect(customer.getByTestId("cart-count")).toHaveText("1");
  });
});

test.describe("M5.1 flows on the API", () => {
  test("E2E-004: partner reports a short item, the customer approves the substitute live", async ({
    browser,
  }) => {
    const customer = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
    await expect(partner.getByTestId("view-empty")).toBeVisible();

    await customer.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(customer.getByTestId("cart-count")).toHaveText("1");
    await placeFromCart(customer);
    await customer.getByTestId("view-orders").click();
    await customer.getByTestId("order-card").first().click();
    await expect(customer.getByTestId("order-detail")).toBeVisible();

    const card = partner.locator("li[data-testid^='order-']").first();
    await card.getByTestId("order-accept").click();
    await card.getByTestId("order-shortage").click();
    await card.getByTestId("shortage-reason").fill("Last case was damaged");
    await card.getByTestId("shortage-send").click();
    await expect(card.getByTestId("order-substitution")).toContainText(`${ROSE} → ${CAVA}`);
    await expect(card.getByTestId("order-prepare")).toHaveCount(0);
    await shot(partner, "partner-shortage-waiting");

    // The customer's open order shows the proposal without a reload; nothing changed yet.
    const panel = customer.getByTestId("substitution");
    await expect(panel.getByTestId("substitution-proposal")).toContainText(CAVA);
    await shot(customer, "customer-substitution-proposal");
    await panel.getByTestId("substitution-approve").click();
    await expect(customer.getByTestId("order-detail")).toContainText(CAVA);

    await expect(card.getByTestId("order-substitution")).toContainText(`accepted ${CAVA}`);
    await card.getByTestId("order-prepare").click();
    await expect(card).toContainText("Preparing");
    await expectJournaled(api, [
      "order.created",
      "order.accepted",
      "substitution.awaiting_approval",
      "order.line_substituted",
      "substitution.approved",
      "order.preparing",
    ]);
  });

  test("E2E-007: two changes on one version, the second conflicts and is re-proposed", async ({
    browser,
  }) => {
    const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(draft.id);
    await checkoutCart(api);

    const organizer = await signedIn(browser, WEB, ACTOR.customerA, "/events", true);
    const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin, "/events");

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
    const [event] = await api.listEvents();
    const full = await api.getEvent(event!.id);
    await api.proposeEventRevision(event!.id, {
      baseVersion: 1,
      details: { ...full.details, durationHours: event!.details.durationHours + 1 },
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
    await expectJournaled(api, [
      "event.revision.proposed",
      "event.revision.proposed",
      "event.revision.applied",
      "event.revision.conflict",
      // Rebasing proposes the change again on the new version.
      "event.revision.proposed",
      "event.revision.applied",
    ]);
  });

  test("E2E-009: Panther AI triages, a support agent replies and issues a capped simulated credit", async ({
    browser,
  }) => {
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutCart(api);
    const orderId = done.orderIds[0]!;

    const customer = await signedIn(browser, WEB, ACTOR.customerA, "/support", true);
    const admin = await signedIn(browser, ADMIN, ACTOR.support, "/support");
    await expect(admin.getByTestId("view-empty")).toBeVisible();

    await customer.getByTestId("support-order").selectOption(orderId);
    await customer.getByTestId("support-submit").click();
    await expect(customer.getByText("Required")).toBeVisible();
    await customer.getByTestId("support-message").fill("A bottle arrived broken");
    await customer.getByTestId("support-submit").click();
    await expect(customer.getByTestId("ticket-detail")).toBeVisible();
    await expect(customer.getByTestId("msg-AI")).toContainText("needs a person");
    await expect(customer.getByTestId("msg-AI")).toContainText("can't issue refunds or credits");
    const ticketId = customer.url().split("/support/")[1]!.split("?")[0]!;

    await admin.getByTestId(`ticket-${ticketId}`).click();
    const detail = admin.getByTestId("ticket-detail");
    await detail.getByTestId("ticket-assign").click();
    await detail.getByTestId("ticket-reply").fill("So sorry. Is the rest of the order fine?");
    await detail.getByTestId("ticket-reply-send").click();
    await expect(customer.getByTestId("msg-AGENT")).toContainText("So sorry");

    await detail.getByTestId("ticket-action").selectOption("CREDIT");
    await detail.getByTestId("ticket-amount").fill("500.00");
    await detail.getByTestId("ticket-note").fill("Broken in transit");
    await detail.getByTestId("ticket-resolve").click();
    await expect(detail.getByText(/Enter an amount like 32.00/)).toBeVisible();
    await detail.getByTestId("ticket-amount").fill("10.00");
    await detail.getByTestId("ticket-resolve").click();
    await expect(detail.getByTestId("ticket-resolution")).toContainText("$10.00");
    await shot(admin, "support-resolved");

    await expect(customer.getByTestId("ticket-resolution")).toContainText("A credit of $10.00");
    await shot(customer, "customer-ticket-resolved");
    await customer.getByTestId("ticket-close").click();
    await expect(customer.getByTestId("ticket-closed")).toBeVisible();
    await expectJournaled(api, [
      "ticket.opened",
      "ticket.triaged",
      "ticket.assigned",
      "ticket.agent_replied",
      "ticket.resolved",
      "ticket.credit_simulated",
      "ticket.closed",
    ]);
  });
});

test.describe("M5.2 customer flows on the API", () => {
  test("a support credit lands in the wallet, pays an order, and a declined order refunds it as credit", async ({
    browser,
  }) => {
    await api.addToCart(ITEM.sparkling, 1);
    const first = await checkoutCart(api);
    const ticket = await api.openTicket({ orderId: first.orderIds[0]!, message: "A bottle arrived broken" });
    const support = api.ops(ACTOR.support);
    const assigned = await support.assignTicket(ticket.id, ticket.version);
    await support.resolveTicket(
      ticket.id,
      { action: "CREDIT", amountMinor: 3200, note: "Broken in transit" },
      assigned.version
    );

    const page = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
    await expect(page.getByTestId("notify-count")).toBeVisible();
    await page.getByTestId("notify-link").click();
    const resolved = page.getByTestId("notification").filter({ hasText: "Your help request was resolved" });
    await expect(resolved).toHaveAttribute("data-read", "false");
    await shot(page, "customer-notifications");
    await resolved.click();
    await expect(page.getByTestId("ticket-resolution")).toContainText("A credit of $32.00");

    await page.goto(`${WEB}/wallet`);
    await expect(page.getByTestId("wallet-balance")).toHaveText("$32.00");
    await shot(page, "customer-wallet-credit");

    // Pay for a new order with the credit.
    await page.goto(`${WEB}/`);
    await page.getByRole("button", { name: `Add ${ROSE} to cart` }).click();
    await expect(page.getByTestId("cart-count")).toHaveText("1");
    await page.getByTestId("cart-link").click();
    await page.getByTestId("checkout").click();
    await expect(page.getByTestId("wallet-available")).toContainText("$32.00");
    await page.getByTestId("pay-SIM_WALLET").check();
    await page.getByTestId("place-order").click();
    await expect(page.getByTestId("checkout-success")).toBeVisible();
    await page.goto(`${WEB}/wallet`);
    await expect(page.getByTestId("wallet-balance")).toHaveText("$0.00");
    await expect(page.locator("[data-testid='wallet-entry'][data-kind='DEBIT']")).toHaveCount(1);

    // The store declines that order: the money goes back to the wallet, not to a card.
    const orders = await api.listOrders();
    const walletOrder = orders.find((o) => o.id !== first.orderIds[0])!;
    const card = partner.getByTestId(`order-${walletOrder.id}`);
    await card.getByTestId("order-reject").click();
    await card.getByTestId("order-reject-reason").fill("Closed for inventory");
    await card.getByTestId("order-reject-confirm").click();
    await expect(page.getByTestId("wallet-balance")).toHaveText("$32.00");
    await expect(page.locator("[data-testid='wallet-entry'][data-kind='CREDIT']")).toHaveCount(2);
    await shot(page, "customer-wallet-refund");
    await expectJournaled(api, ["ticket.resolved", "order.created", "order.rejected"]);
  });

  test("an approved item change creates a partner order; the organizer and events team chat live", async ({
    browser,
  }) => {
    const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(draft.id);
    await checkoutCart(api);
    const [event] = await api.listEvents();
    const catalog = await api.listCatalog();
    const providers = await api.listProviders();
    const harbor = providers.find((p) => p.name.startsWith("Harbor"))!.id;
    const line = event!.details.items.find((i) => {
      const c = catalog.find((x) => x.id === i.referenceId);
      return c?.kind === "PRODUCT" && c.providerId === harbor;
    })!;
    expect(line, "the drafted event has a Harbor product").toBeTruthy();

    const organizer = await signedIn(browser, WEB, ACTOR.customerA, `/events/${event!.id}`, true);
    const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin, "/events");
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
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
    await expectJournaled(api, [
      "event.revision.proposed",
      "event.message_posted",
      "event.revision.approved",
      "order.created",
      "event.revision.applied",
      "event.message_posted",
    ]);
  });
});

test.describe("M5.3 portals on the API", () => {
  test("a partner reprices and hides a listing; the customer sees it and the cart keeps its price", async ({
    browser,
  }) => {
    const shopper = await signedIn(browser, WEB, ACTOR.customerA, `/items/${ITEM.sparkling}`, true);
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor, "/catalog");
    const detail = shopper.getByTestId("item-detail");
    await expect(detail).toContainText("$32.00");
    await shopper.getByTestId("detail-add").click();
    await expect(shopper.getByTestId("cart-count")).toHaveText("1");

    const card = partner.getByTestId(`listing-${ITEM.sparkling}`);
    await card.getByTestId("listing-price").fill("35.50");
    await card.getByTestId("listing-save").click();
    await expect(partner.getByTestId("toast")).toContainText("Listing updated.");
    await expect(card).toContainText("$35.50");

    // The customer's open page updates live; the cart line keeps the price that was shown.
    await expect(detail).toContainText("$35.50");
    await shopper.getByTestId("cart-link").click();
    await expect(shopper.getByText("$32.00").first()).toBeVisible();

    await card.getByTestId("listing-toggle").click();
    await expect(card).toContainText("Hidden");
    await shot(partner, "partner-catalog-hidden");
    await shopper.goto(`${WEB}/`);
    await expect(shopper.getByRole("button", { name: /^Add / }).first()).toBeVisible();
    await expect(shopper.getByRole("button", { name: `Add ${ROSE} to cart` })).toHaveCount(0);
    await shot(shopper, "customer-catalog-without-hidden");
    await expectJournaled(api, ["catalog.listing_updated", "catalog.listing_updated"]);
  });

  test("a new customer order shows on the dashboard and in the partner's notifications", async ({
    browser,
  }) => {
    const partner = await signedIn(browser, PARTNERS, ACTOR.partnerHarbor);
    await expect(partner.getByTestId("tile-unread")).toContainText("0");
    const shopper = await signedIn(browser, WEB, ACTOR.customerA, `/items/${ITEM.sparkling}`, true);
    await shopper.getByTestId("detail-add").click();
    await placeFromCart(shopper);

    await expect(partner.getByTestId("tile-incoming")).toContainText("1");
    await expect(partner.getByTestId("tile-unread")).toContainText("1");
    await partner.getByTestId("tile-unread").getByRole("link").click();
    const n = partner.getByTestId("notification").first();
    await expect(n).toHaveAttribute("data-read", "false");
    await shot(partner, "partner-notifications");
    await n.getByRole("link").click();
    await expect(partner.getByTestId("order-history")).toContainText("Created");
  });

  test("a help request reaches support's notifications live; the org admin hides a listing from customers", async ({
    browser,
  }) => {
    const support = await signedIn(browser, ADMIN, ACTOR.support, "/notifications");
    await expect(support.getByTestId("view-empty")).toBeVisible();

    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutCart(api);
    await api.openTicket({ orderId: done.orderIds[0]!, message: "One bottle is missing from my bag" });
    const n = support.getByTestId("notification").first();
    await expect(n).toContainText("New help request");
    await shot(support, "support-notification");
    await n.getByRole("link").click();
    await expect(support).toHaveURL(/\/support/);

    // The org admin hides a listing; the shopper's catalog drops it.
    const shopper = await signedIn(browser, WEB, ACTOR.customerA, "/", true);
    await expect(shopper.getByRole("button", { name: `Add ${ROSE} to cart` })).toBeVisible();
    const admin = await signedIn(browser, ADMIN, ACTOR.orgAdmin, "/catalog");
    const card = admin.getByTestId(`listing-${ITEM.sparkling}`);
    await card.getByTestId("listing-toggle").click();
    await expect(card).toContainText("Hidden");
    await shopper.reload();
    await expect(shopper.getByRole("button", { name: /^Add / }).first()).toBeVisible();
    await expect(shopper.getByRole("button", { name: `Add ${ROSE} to cart` })).toHaveCount(0);
  });
});

test("security: a customer's markup in a help request renders as text for the customer and for support", async ({
  browser,
}) => {
  const PAYLOAD = `<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script> Wrong bottle`;
  const ticket = await api.openTicket({ orderId: null, message: PAYLOAD });
  const inert = async (page: Page) => {
    await expect(page.getByText(PAYLOAD, { exact: false }).first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(page.locator("img[src='x']")).toHaveCount(0);
  };
  await inert(await signedIn(browser, WEB, ACTOR.customerA, `/support/${ticket.id}`));
  const support = await signedIn(browser, ADMIN, ACTOR.support, "/support");
  await support.getByTestId(`ticket-${ticket.id}`).click();
  await inert(support);
});
