import { ACTOR } from "@bp/api-client";
import { mkdirSync, writeFileSync } from "node:fs";
import { SIM } from "./playwright.config";

/**
 * Observability evidence (docs/12, M5.4): after the suite, keep the simulator's per-flow metrics
 * and its most recent trace spans. Spans carry no arguments or personal data by construction.
 */
export default async function teardown() {
  const get = async (path: string) => {
    const res = await fetch(`${SIM}${path}`, { headers: { "x-demo-actor": ACTOR.orgAdmin } });
    return res.ok ? ((await res.json()) as { data: unknown }).data : { status: res.status };
  };
  try {
    const evidence = { metrics: await get("/v1/sim/metrics"), traces: await get("/v1/sim/traces?limit=500") };
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/sim-traces.json", JSON.stringify(evidence, null, 2));
  } catch (e) {
    console.warn(`Could not collect simulator traces: ${(e as Error).message}`);
  }
}
