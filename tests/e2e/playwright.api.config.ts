import { defineConfig, devices } from "@playwright/test";

/**
 * Every app against the production API (docs/19_M6_PLAN.md M6.6b, M6.6c): apps/api on PostgreSQL
 * with the development sign-in, demo seed and simulation, and the six already-built apps, which switch
 * to it with `?api=<origin>`. Needs a PostgreSQL server (E2E_DATABASE_URL names the
 * database to recreate, default postgres://postgres@localhost:5432/bp_e2e); run `pnpm build` first.
 */
export const API = "http://localhost:4400";
export const WEB = "http://localhost:4410";
export const MOBILE = "http://localhost:4420";
export const PARTNERS = "http://localhost:4430";
export const PROFESSIONALS = "http://localhost:4440";
export const ADMIN = "http://localhost:4450";
export const DRIVER = "http://localhost:4460";

const next = (app: string, url: string) => ({
  command: `pnpm exec next start -p ${new URL(url).port}`,
  cwd: `../../apps/${app}`,
  url,
  reuseExistingServer: false,
  timeout: 120_000,
});
const expo = (app: string, url: string) => ({
  command: "node scripts/serve-dist.mjs",
  cwd: `../../apps/${app}`,
  url,
  env: { PORT: new URL(url).port },
  reuseExistingServer: false,
  timeout: 60_000,
});
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:5432/bp_e2e";

export default defineConfig({
  testDir: "./api-specs",
  // One shared database: tests reset it and must not run at the same time.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  outputDir: "test-results/api",
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report/api" }]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure", ...devices["Desktop Chrome"] },
  webServer: [
    {
      command: "node ../../tests/e2e/api-db.mjs && pnpm start",
      cwd: "../../apps/api",
      url: `${API}/v1/health/ready`,
      env: {
        DATABASE_URL,
        PORT: new URL(API).port,
        AUTH_PROVIDER: "dev",
        SEED_DEMO: "1",
        SIMULATION: "1",
        // Every browser in the suite signs in from one address, many times a minute. The limits have
        // their own tests in apps/api (identity.test.ts).
        RATE_LIMIT_PER_MINUTE: "0",
        SIGN_IN_LIMIT_PER_MINUTE: "0",
        CORS_ORIGINS: [WEB, MOBILE, PARTNERS, PROFESSIONALS, ADMIN, DRIVER].join(","),
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    next("customer-web", WEB),
    expo("customer-mobile", MOBILE),
    next("partners-web", PARTNERS),
    next("professionals-web", PROFESSIONALS),
    next("admin-web", ADMIN),
    expo("driver-mobile", DRIVER),
  ],
});
