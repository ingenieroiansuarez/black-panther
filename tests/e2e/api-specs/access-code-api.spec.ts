import { ACTOR } from "@bp/api-client";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, API, DRIVER, MOBILE, PARTNERS, PROFESSIONALS, WEB } from "../playwright.api.config";
import { resetWorld } from "./helpers";

/**
 * M6.7a: a public demo asks for its access code before any account (ADR-030). The suite's API runs
 * without a code, so the browser is told the API wants one (the sign-in methods say so) and a wrong
 * code is answered as the API would; the right path goes through to the real API with the code in
 * the request. The API's own check of the code is in `identity.test.ts`.
 */
const APPS: Array<[string, string]> = [
  [WEB, ACTOR.customerA],
  [MOBILE, ACTOR.customerA],
  [PARTNERS, ACTOR.partnerHarbor],
  [PROFESSIONALS, ACTOR.bartender1],
  [ADMIN, ACTOR.orgAdmin],
  [DRIVER, ACTOR.driverA],
];
const CODE = "panther-demo-code";

async function wantCode(page: Page) {
  await page.route(`${API}/v1/auth/methods`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { data: Array<{ provider: string; accessCodeRequired?: boolean }> };
    for (const m of body.data) if (m.provider === "dev") m.accessCodeRequired = true;
    await route.fulfill({ response: res, json: body });
  });
  const sent: Array<string | undefined> = [];
  let refuse = true;
  await page.route(`${API}/v1/auth/session`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push((route.request().postDataJSON() as { accessCode?: string }).accessCode);
    if (!refuse) return route.fallback();
    refuse = false;
    await route.fulfill({
      status: 401,
      json: { error: { code: "AUTH_REQUIRED", message: "Sign-in failed", correlationId: "e2e" } },
    });
  });
  return sent;
}

test.beforeAll(resetWorld);

for (const [base, actor] of APPS) {
  test(`${new URL(base).port}: sign-in asks for the demo access code`, async ({ page }) => {
    const sent = await wantCode(page);
    await page.goto(`${base}/?api=${encodeURIComponent(API)}`);
    const code = page.getByTestId("sign-in-code");
    await expect(code).toBeVisible();
    const account = page.getByTestId(`sign-in-as-${actor}`);

    // No code: the screen says so and nothing is sent.
    await account.click();
    await expect(page.getByTestId("sign-in-error")).toContainText("Enter the demo access code first.");
    expect(sent).toEqual([]);

    // A wrong code: the API refuses and the screen says the code didn't work.
    await code.fill("wrong-code-123");
    await account.click();
    await expect(page.getByTestId("sign-in-error")).toContainText("That code didn't work.");

    // The right code signs in.
    await code.fill(CODE);
    await account.click();
    await expect(page.getByTestId("sign-in")).toHaveCount(0);
    // An operations app's simulation console may then sign other demo people in, with the same code.
    expect(sent.slice(0, 2)).toEqual(["wrong-code-123", CODE]);
    expect(sent.slice(2).every((c) => c === CODE)).toBe(true);
  });
}
