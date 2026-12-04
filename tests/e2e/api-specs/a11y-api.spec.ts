import AxeBuilder from "@axe-core/playwright";
import { ACTOR, ITEM, PROVIDERS } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { ADMIN, DRIVER, MOBILE, PARTNERS, PROFESSIONALS, WEB } from "../playwright.api.config";
import { checkoutCart, quiet, resetWorld, restWorld, signIn } from "./helpers";

/**
 * M6.6c2: the accessibility audit (specs/a11y) on the production API. axe-core scans every screen of
 * every app, signed in as its own person, against a seeded record so lists, details and badges render
 * with content. Serious and critical violations fail; the full report of every finding is attached.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface World {
  orderId: string;
  eventId: string;
  ticketId: string;
  bookingId: string;
}

async function seed(): Promise<World> {
  await resetWorld();
  const api = restWorld();
  await api.addToCart(ITEM.sparkling, 2);
  const order = await checkoutCart(api);
  const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
  await api.addEventDraftToCart(draft.id);
  await checkoutCart(api);
  const [event] = await api.listEvents();
  const ticket = await api.openTicket({
    orderId: order.orderIds[0]!,
    message: "One bottle is missing from my bag",
  });
  const [booking] = await api.ops(ACTOR.bartender1).listBookings();
  return { orderId: order.orderIds[0]!, eventId: event!.id, ticketId: ticket.id, bookingId: booking!.id };
}

/** A context signed in to `base` as `actor`, with reduced motion. */
async function open(browser: Browser, base: string, actor: string, mobile: boolean) {
  const context = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" }
      : { reducedMotion: "reduce" }
  );
  const page = await context.newPage();
  await signIn(page, base, actor);
  return page;
}

async function scan(page: Page, label: string) {
  // Let data arrive, so the scan sees the loaded screen rather than its skeleton.
  await quiet(page);
  await expect(page.locator("[aria-busy='true']")).toHaveCount(0, { timeout: 10_000 });
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  await test.info().attach(`axe-${label}.json`, {
    body: JSON.stringify(result.violations, null, 2),
    contentType: "application/json",
  });
  summary.push({
    screen: label,
    rules: result.passes.length,
    violations: result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
  });
  const blocking = result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(blocking, `${label}: ${blocking.join("\n")}`).toEqual([]);
}

/** The session and the API choice are remembered, so later screens open by path alone. */
async function visit(page: Page, base: string, path: string, label: string) {
  await page.goto(`${base}${path}`);
  await expect(page.getByTestId("sign-in")).toHaveCount(0);
  await expect(page.locator("main, [role='main'], #root").first()).toBeVisible();
  await scan(page, label);
}

let w: World;
const summary: {
  screen: string;
  rules: number;
  violations: { id: string; impact?: string | null; nodes: number }[];
}[] = [];
test.beforeAll(async () => {
  w = await seed();
});
test.afterAll(() => {
  mkdirSync("test-results/api", { recursive: true });
  writeFileSync("test-results/api/a11y-summary.json", JSON.stringify(summary, null, 2));
});

test.describe("axe on the API: WCAG 2.2 AA, serious and critical", () => {
  // Each test scans up to 21 screens, about a second each, so the default 30 s is too tight.
  test.describe.configure({ timeout: 120_000 });

  test("customer web at phone size", async ({ browser }) => {
    const page = await open(browser, WEB, ACTOR.customerA, true);
    const harbor = PROVIDERS[0]!.id;
    const paths: [string, string][] = [
      ["/", "home"],
      ["/search?q=rose", "search"],
      [`/items/${ITEM.sparkling}`, "item"],
      [`/providers/${harbor}`, "provider"],
      ["/delivery", "delivery"],
      ["/services", "services"],
      ["/ai", "ai"],
      ["/cart", "cart"],
      ["/orders", "orders"],
      [`/orders/${w.orderId}`, "order"],
      ["/events", "events"],
      ["/events/new", "event-new"],
      [`/events/${w.eventId}`, "event"],
      [`/events/${w.eventId}/documents`, "event-documents"],
      ["/support", "support"],
      [`/support/${w.ticketId}`, "ticket"],
      ["/wallet", "wallet"],
      ["/notifications", "notifications"],
      ["/promotions", "promotions"],
      ["/profile", "profile"],
      ["/addresses", "addresses"],
    ];
    for (const [path, label] of paths) await visit(page, WEB, path, `customer-${label}`);
  });

  test("partner portal", async ({ browser }) => {
    const page = await open(browser, PARTNERS, ACTOR.partnerHarbor, false);
    for (const [path, label] of [
      ["/", "home"],
      [`/orders/${w.orderId}`, "order"],
      ["/catalog", "catalog"],
      ["/inventory", "inventory"],
      ["/events", "events"],
      ["/notifications", "notifications"],
      ["/analytics", "analytics"],
      ["/team", "team"],
      ["/settings", "settings"],
    ] as const)
      await visit(page, PARTNERS, path, `partners-${label}`);
  });

  test("professional portal", async ({ browser }) => {
    const page = await open(browser, PROFESSIONALS, ACTOR.bartender1, false);
    for (const [path, label] of [
      ["/", "home"],
      [`/bookings/${w.bookingId}`, "booking"],
      ["/calendar", "calendar"],
      ["/services", "services"],
      ["/events", "events"],
      ["/notifications", "notifications"],
      ["/team", "team"],
      ["/profile", "profile"],
    ] as const)
      await visit(page, PROFESSIONALS, path, `pros-${label}`);
  });

  test("admin Control Center as Org Admin", async ({ browser }) => {
    const page = await open(browser, ADMIN, ACTOR.orgAdmin, false);
    for (const [path, label] of [
      ["/", "overview"],
      ["/notifications", "notifications"],
      ["/dispatch", "dispatch"],
      ["/drivers", "drivers"],
      [`/drivers/${ACTOR.driverA}`, "driver"],
      ["/orders", "orders"],
      [`/orders/${w.orderId}`, "order"],
      ["/bookings", "bookings"],
      ["/events", "events"],
      ["/support", "support"],
      ["/partners", "partners"],
      [`/partners/${PROVIDERS[0]!.id}`, "partner"],
      ["/catalog", "catalog"],
      ["/users", "users"],
      [`/users/${ACTOR.driverA}`, "user"],
      ["/metrics", "metrics"],
      ["/scenarios", "scenarios"],
      ["/system", "system"],
      ["/journal", "journal"],
      ["/profile", "profile"],
    ] as const)
      await visit(page, ADMIN, path, `admin-${label}`);
  });

  test("customer mobile (Expo web) tabs", async ({ browser }) => {
    const page = await open(browser, MOBILE, ACTOR.customerA, true);
    await scan(page, "cm-home");
    for (const tab of ["catalog", "events", "orders", "cart"]) {
      await page.getByTestId(`tab-${tab}`).click();
      await scan(page, `cm-${tab}`);
    }
  });

  test("driver (Expo web) tabs", async ({ browser }) => {
    const page = await open(browser, DRIVER, ACTOR.driverA, true);
    await scan(page, "driver-work");
    for (const tab of ["history", "profile"]) {
      await page.getByTestId(`tab-${tab}`).click();
      await scan(page, `driver-${tab}`);
    }
  });
});

test("keyboard: the skip link is the first stop on every portal, signed in", async ({ browser }) => {
  for (const [base, actor] of [
    [WEB, ACTOR.customerA],
    [PARTNERS, ACTOR.partnerHarbor],
    [PROFESSIONALS, ACTOR.bartender1],
    [ADMIN, ACTOR.orgAdmin],
  ] as const) {
    const page = await open(browser, base, actor, false);
    await page.reload();
    await expect(page.getByTestId("sign-in")).toHaveCount(0);
    await page.keyboard.press("Tab");
    const skip = page.locator(":focus");
    await expect(skip).toHaveAttribute("href", "#main");
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main")).toBeFocused();
    await page.context().close();
  }
});
