import { defineConfig, devices } from "@playwright/test";

/**
 * Customer apps against the production API (docs/19_M6_PLAN.md M6.6b): apps/api on PostgreSQL with
 * the development sign-in, demo seed and simulation, and the already-built customer web and mobile
 * apps, which switch to it with `?api=<origin>`. Needs a PostgreSQL server (E2E_DATABASE_URL names the
 * database to recreate, default postgres://postgres@localhost:5432/bp_e2e); run `pnpm build` first.
 */
export const API = "http://localhost:4400";
export const WEB = "http://localhost:4410";
export const MOBILE = "http://localhost:4420";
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
        CORS_ORIGINS: `${WEB},${MOBILE}`,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `pnpm exec next start -p ${new URL(WEB).port}`,
      cwd: "../../apps/customer-web",
      url: WEB,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "node scripts/serve-dist.mjs",
      cwd: "../../apps/customer-mobile",
      url: MOBILE,
      env: { PORT: new URL(MOBILE).port },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
