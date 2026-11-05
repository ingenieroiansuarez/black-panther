import AxeBuilder from "@axe-core/playwright";
import { ACTOR, ITEM, PROVIDERS, SEED_ADDRESSES } from "@bp/api-client";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { APP, SIM } from "../playwright.config";

/**
 * M5.4 accessibility audit (docs/13 "accessibility scans", CLAUDE.md WCAG 2.2 AA goal): axe-core on
 * every screen of every app, against a seeded shared world so lists, details and badges render with
 * content. Serious and critical violations fail; the full report of every finding is attached.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

let keySeq = 0;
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
      "idempotency-key": `a11y-${Date.now()}-${keySeq++}`,
    },
    body: JSON.stringify({ facet, method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}
const customer = <T>(method: string, ...args: unknown[]) =>
  rpc<T>(ACTOR.customerA, "customer", method, ...args);

async function checkout(key: string) {
  const cart = await customer<{ id: string; lines: { id: string }[] }>("getCart");
  const cs = await customer<{ id: string }>(
    "createCheckout",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return customer<{ orderIds: string[] }>(
    "confirmCheckout",
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-confirm`
  );
}

interface World {
  orderId: string;
  eventId: string;
  ticketId: string;
  bookingId: string;
}

async function seed(): Promise<World> {
  const reset = await fetch(`${SIM}/v1/sim/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: JSON.stringify({ seed: 1 }),
  });
  expect(reset.status).toBe(200);
  await customer("addToCart", ITEM.sparkling, 2);
  const order = await checkout(`a11y-order-${Date.now()}`);
  const draft = await customer<{ id: string }>(
    "draftEventFromPrompt",
    "Rooftop birthday for 30 guests on Saturday",
    "en"
  );
  await customer("addEventDraftToCart", draft.id);
  await checkout(`a11y-event-${Date.now()}`);
  const [event] = await customer<{ id: string }[]>("listEvents");
  const ticket = await customer<{ id: string }>("openTicket", {
    orderId: order.orderIds[0],
    message: "One bottle is missing from my bag",
  });
  const [booking] = await rpc<{ id: string }[]>(ACTOR.bartender1, "ops", "listBookings");
  return { orderId: order.orderIds[0]!, eventId: event!.id, ticketId: ticket.id, bookingId: booking!.id };
}

async function open(browser: Browser, mobile: boolean) {
  const context = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" }
      : { reducedMotion: "reduce" }
  );
  return context.newPage();
}

async function scan(page: Page, label: string) {
  // Let data arrive, so the scan sees the loaded screen rather than its skeleton.
  await page.waitForLoadState("networkidle");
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

async function visit(page: Page, base: string, path: string, label: string) {
  await page.goto(`${base}${path}${path.includes("?") ? "&" : "?"}sim=${encodeURIComponent(SIM)}`);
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
test.afterAll(async () => {
  // Evidence for the M5.4 report: every screen scanned, rules passed and any lesser findings.
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/a11y-summary.json", JSON.stringify(summary, null, 2));
});

test("the scanner reports a known violation (self-check)", async ({ page }) => {
  await page.setContent(
    `<html lang="en"><body><main><img src="x.png"><button></button></main></body></html>`
  );
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(result.violations.map((v) => v.id)).toEqual(expect.arrayContaining(["image-alt", "button-name"]));
});

test.describe("axe: WCAG 2.2 AA, serious and critical", () => {
  // Each test scans up to 21 screens, about a second each, so the default 30 s is too tight.
  test.describe.configure({ timeout: 120_000 });

  test("customer web at phone size", async ({ browser }) => {
    const page = await open(browser, true);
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
    for (const [path, label] of paths) await visit(page, APP.customer, path, `customer-${label}`);
  });

  test("partner portal", async ({ browser }) => {
    const page = await open(browser, false);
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
      await visit(page, APP.partners, path, `partners-${label}`);
  });

  test("professional portal", async ({ browser }) => {
    const page = await open(browser, false);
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
      await visit(page, APP.professionals, path, `pros-${label}`);
  });

  test("admin Control Center as Org Admin", async ({ browser }) => {
    const page = await open(browser, false);
    await page.goto(`${APP.admin}/?sim=${encodeURIComponent(SIM)}`);
    await page.getByTestId("actor-select").selectOption(ACTOR.orgAdmin);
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
      await visit(page, APP.admin, path, `admin-${label}`);
  });

  test("customer mobile (Expo web) tabs", async ({ browser }) => {
    const page = await open(browser, true);
    await visit(page, APP.customerMobile, "/", "cm-home");
    for (const tab of ["catalog", "events", "orders", "cart"]) {
      await page.getByTestId(`tab-${tab}`).click();
      await scan(page, `cm-${tab}`);
    }
  });

  test("driver (Expo web) tabs", async ({ browser }) => {
    const page = await open(browser, true);
    await visit(page, APP.driver, "/", "driver-work");
    for (const tab of ["history", "profile"]) {
      await page.getByTestId(`tab-${tab}`).click();
      await scan(page, `driver-${tab}`);
    }
  });
});

test.describe("keyboard", () => {
  test("the skip link is the first stop and moves focus to the main content", async ({ browser }) => {
    const page = await open(browser, false);
    for (const base of [APP.customer, APP.partners, APP.professionals, APP.admin]) {
      await page.goto(`${base}/?sim=${encodeURIComponent(SIM)}`);
      await page.keyboard.press("Tab");
      const skip = page.locator(":focus");
      await expect(skip).toHaveAttribute("href", "#main");
      await expect(skip).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page.locator("#main")).toBeFocused();
    }
  });
});
