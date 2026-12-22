import { parseArgs } from "node:util";
import { ACTOR, ITEM } from "@bp/api-client";
import { runLoadSmoke, SMOKE_DEFAULTS } from "./load-smoke";

/**
 * pnpm --filter @bp/api load:smoke -- --base http://localhost:4200/v1 [--browsers 5] [--seconds 60]
 *   [--rate 15] [--checkouts 5] [--max-requests 3000] [--p95-ms 1500]
 * --rate is requests a second for the whole run; 0 turns pacing off (only for an API without limits).
 * The access code, when the API asks for one, comes from DEMO_ACCESS_CODE, never from a flag, so it
 * stays out of shell history. Against any host other than this computer the buyer places no orders
 * unless --checkouts is given, so a run never leaves orders in a shared demo by accident.
 * Prints the report as JSON and exits 1 when the budget is not met.
 */
const { values } = parseArgs({
  options: {
    base: { type: "string", default: process.env.SMOKE_BASE_URL ?? "http://localhost:4200/v1" },
    browsers: { type: "string" },
    seconds: { type: "string" },
    checkouts: { type: "string" },
    "max-requests": { type: "string" },
    rate: { type: "string" },
    "p95-ms": { type: "string" },
  },
});

const num = (v: string | undefined, fallback: number, name: string) => {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number, got ${v}`);
  return n;
};
const base = values.base!.replace(/\/$/, "");
const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname);

const report = await runLoadSmoke({
  base,
  browsers: num(values.browsers, SMOKE_DEFAULTS.browsers, "browsers"),
  durationMs: num(values.seconds, SMOKE_DEFAULTS.durationMs / 1000, "seconds") * 1000,
  checkouts: num(values.checkouts, local ? SMOKE_DEFAULTS.checkouts : 0, "checkouts"),
  maxRequests: num(values["max-requests"], SMOKE_DEFAULTS.maxRequests, "max-requests"),
  ratePerSecond: num(values.rate, SMOKE_DEFAULTS.ratePerSecond, "rate") || undefined,
  accessCode: process.env.DEMO_ACCESS_CODE?.trim() || null,
  customerId: ACTOR.customerA,
  itemId: ITEM.tonic,
  budget: {
    p95Ms: num(values["p95-ms"], SMOKE_DEFAULTS.budget.p95Ms, "p95-ms"),
    errorRate: SMOKE_DEFAULTS.budget.errorRate,
  },
});
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.passed ? 0 : 1;
