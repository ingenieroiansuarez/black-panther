import { defineConfig, devices } from "@playwright/test";

/**
 * Cross-app suite: one simulator-api and the six already-built apps, each opened in its own browser
 * context as a different actor. Apps switch to the shared world with `?sim=<origin>` on first load,
 * so the production builds are used as-is (run `pnpm build` first).
 */
export const SIM = "http://localhost:4100";
export const APP = {
  customer: "http://localhost:4110",
  customerMobile: "http://localhost:4120",
  partners: "http://localhost:4130",
  professionals: "http://localhost:4140",
  admin: "http://localhost:4150",
  driver: "http://localhost:4160",
} as const;

const next = (app: string, url: string) => ({
  command: `pnpm exec next start -p ${new URL(url).port}`,
  cwd: `../../apps/${app}`,
  url,
  reuseExistingServer: false,
  timeout: 120_000,
});

export default defineConfig({
  testDir: "./specs",
  globalTeardown: "./teardown.ts",
  // One shared world: tests reset it and must not run at the same time.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Desktop Chrome"] },
  webServer: [
    {
      command: "pnpm --filter @bp/simulator-api start",
      url: `${SIM}/v1/health`,
      env: { PORT: "4100", SIM_DB: "../../tests/e2e/.data/e2e-sim.sqlite" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    next("customer-web", APP.customer),
    next("partners-web", APP.partners),
    next("admin-web", APP.admin),
    next("professionals-web", APP.professionals),
    {
      command: "node scripts/serve-dist.mjs",
      cwd: "../../apps/customer-mobile",
      url: APP.customerMobile,
      env: { PORT: new URL(APP.customerMobile).port },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "node scripts/serve-dist.mjs",
      cwd: "../../apps/driver-mobile",
      url: APP.driver,
      env: { PORT: new URL(APP.driver).port },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
