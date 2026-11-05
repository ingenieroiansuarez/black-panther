import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT ?? 3600);

/**
 * Smoke for the driver app's Metro web export (`pnpm build` -> dist/). It proves the real bundle
 * runs and captures phone-sized screenshots; native iOS/Android runs remain a later gate (ADR-016).
 */
export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "iphone", use: { ...devices["iPhone 14"], browserName: "chromium" } }],
  webServer: {
    command: `node scripts/serve-dist.mjs`,
    url: `http://localhost:${PORT}`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
