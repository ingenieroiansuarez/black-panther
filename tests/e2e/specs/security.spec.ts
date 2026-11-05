import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { APP, SIM } from "../playwright.config";

/**
 * M5.4 security cases that need a browser (docs/12, docs/13 "injection"): text a customer typed is
 * shown as text in every app that renders it, and never runs as markup.
 */
const PAYLOAD = `<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script> Wrong bottle`;

async function call<T>(actor: string, facet: string, method: string, ...args: unknown[]): Promise<T> {
  const res = await fetch(`${SIM}/v1/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": actor },
    body: JSON.stringify({ facet, method, args }),
  });
  const json = (await res.json()) as { data: T; error?: { code: string } };
  expect(json.error, method).toBeUndefined();
  return json.data;
}

async function assertInert(page: Page) {
  await expect(page.getByText(PAYLOAD, { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.locator("img[src='x']")).toHaveCount(0);
}

test("a customer's markup in a help request renders as text for the customer and for support", async ({
  browser,
}) => {
  const reset = await fetch(`${SIM}/v1/sim/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-demo-actor": ACTOR.orgAdmin },
    body: JSON.stringify({ seed: 1 }),
  });
  expect(reset.status).toBe(200);
  const ticket = await call<{ id: string }>(ACTOR.customerA, "customer", "openTicket", { message: PAYLOAD });

  const customer = await (await browser.newContext()).newPage();
  await customer.goto(`${APP.customer}/support/${ticket.id}?sim=${encodeURIComponent(SIM)}`);
  await assertInert(customer);

  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`${APP.admin}/support?sim=${encodeURIComponent(SIM)}`);
  await admin.getByTestId("actor-select").selectOption(ACTOR.support);
  await admin.getByTestId(`ticket-${ticket.id}`).click();
  await assertInert(admin);
});
