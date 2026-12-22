import { randomUUID } from "node:crypto";

/**
 * The load smoke (ADR-035): a few simulated shoppers browse the catalog while one buyer checks out,
 * for a bounded time and a bounded number of requests, against any running API. It reports each
 * step's p50 and p95 and the error rate, and fails when they pass the budget. It is a smoke, not a
 * capacity test: the defaults stay far inside the free plans the demo runs on (docs/19, M6.7c3).
 *
 * It signs in through the development provider, so it only runs where that provider is on (local,
 * CI, the demo). Payments are the simulated ones (SIM_CARD_OK): nothing real moves.
 */
export interface LoadSmokeOptions {
  /** The API base, ending in /v1. */
  base: string;
  /** Shoppers browsing at the same time. */
  browsers: number;
  /** How long the shoppers browse. */
  durationMs: number;
  /** Orders the buyer places, one after the other, while the shoppers browse. */
  checkouts: number;
  /** Hard stop on requests sent, so a mistake cannot use up a free plan. */
  maxRequests: number;
  /**
   * Requests per second for the whole run, all shoppers together. It must stay under the API's rate
   * limit for one address (RATE_LIMIT_PER_MINUTE, 1200 a minute by default), or the smoke only
   * measures 429s. Leave it out for no pacing (tests, a local API without limits).
   */
  ratePerSecond?: number;
  /** A request that has not finished, body included, by then is cancelled and counted as an error. */
  requestTimeoutMs?: number;
  /** The demo access code, when the API asks for one (DEMO_ACCESS_CODE). */
  accessCode?: string | null;
  /** The customer the shoppers and the buyer sign in as. */
  customerId: string;
  /** The item the buyer orders. */
  itemId: string;
  budget: { p95Ms: number; errorRate: number };
}

export interface StepStats {
  count: number;
  errors: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface LoadSmokeReport {
  requests: number;
  errors: number;
  /** Requests the API refused with 429; counted as errors too, since the smoke must stay under the limits. */
  rateLimited: number;
  errorRate: number;
  p95Ms: number;
  orders: number;
  elapsedMs: number;
  steps: Record<string, StepStats>;
  /** Error responses by step and status, never with bodies, which can carry personal data. */
  failures: { step: string; status: number }[];
  passed: boolean;
  verdict: string[];
}

export const SMOKE_DEFAULTS = {
  browsers: 5,
  durationMs: 60_000,
  checkouts: 5,
  maxRequests: 3_000,
  // 15 a second is 900 a minute: under the default limit of 1200 a minute for one address.
  ratePerSecond: 15,
  requestTimeoutMs: 10_000,
  budget: { p95Ms: 1_500, errorRate: 0.01 },
} as const;

type Sample = { step: string; ms: number; status: number };

export async function runLoadSmoke(opts: LoadSmokeOptions): Promise<LoadSmokeReport> {
  const samples: Sample[] = [];
  let sent = 0;
  const started = Date.now();
  const deadline = started + opts.durationMs;
  const budgetLeft = () => sent < opts.maxRequests;
  // Pacing: every request takes the next free slot, 1/rate apart, whoever sends it.
  let nextSlot = performance.now();
  const pace = async () => {
    if (!opts.ratePerSecond) return;
    const slot = Math.max(nextSlot, performance.now());
    nextSlot = slot + 1000 / opts.ratePerSecond;
    const wait = slot - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };

  const call = async (
    step: string,
    method: string,
    path: string,
    o: { token?: string; body?: unknown; idempotent?: boolean } = {}
  ) => {
    sent += 1;
    await pace();
    const t0 = performance.now();
    let status = 0;
    let data: unknown;
    try {
      // The timeout covers the body too, and never runs far past the end of the smoke.
      const timeout = Math.min(
        opts.requestTimeoutMs ?? SMOKE_DEFAULTS.requestTimeoutMs,
        Math.max(1_000, deadline - Date.now() + 1_000)
      );
      const res = await fetch(opts.base + path, {
        method,
        signal: AbortSignal.timeout(timeout),
        headers: {
          ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
          ...(o.idempotent ? { "idempotency-key": `smoke-${randomUUID()}` } : {}),
          "x-correlation-id": `smoke-${randomUUID()}`,
        },
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      });
      status = res.status;
      const text = await res.text();
      data = text ? (JSON.parse(text) as { data?: unknown }).data : undefined;
    } catch {
      status = 0; // the connection failed
    }
    samples.push({ step, ms: performance.now() - t0, status });
    return { ok: status >= 200 && status < 300, status, data };
  };

  const signIn = async () => {
    const r = await call("auth.sign_in", "POST", "/auth/session", {
      body: {
        provider: "dev",
        userId: opts.customerId,
        ...(opts.accessCode ? { accessCode: opts.accessCode } : {}),
      },
    });
    if (!r.ok) return null;
    return (r.data as { token: string }).token;
  };

  // Each shopper signs in once, then browses: list, open an item, search, look at the cart.
  const browser = async (n: number) => {
    const token = await signIn();
    if (!token) return;
    const words = ["tequila", "sparkling", "ice", "bartender", "dj"];
    let ids: string[] = [];
    for (let i = 0; Date.now() < deadline && budgetLeft(); i++) {
      if (i % 4 === 0) {
        const list = await call("catalog.list", "GET", "/catalog/items");
        if (list.ok) ids = (list.data as { id: string }[]).map((x) => x.id);
      } else if (i % 4 === 1 && ids.length) {
        await call("catalog.item", "GET", `/catalog/items/${ids[(n + i) % ids.length]}`);
      } else if (i % 4 === 2) {
        await call("catalog.search", "GET", `/catalog/search?q=${words[(n + i) % words.length]}`);
      } else {
        await call("cart.read", "GET", "/cart", { token });
      }
    }
  };

  // The buyer places orders one at a time, the way the customer app does.
  let orders = 0;
  let buyerStopped: string | null = null;
  const buyer = async () => {
    if (opts.checkouts <= 0) return;
    const token = await signIn();
    if (!token) return;
    const address = await call("address.create", "POST", "/addresses", {
      token,
      body: { label: "Load smoke", line1: "1 Test Way", city: "San Diego", postalCode: "92101" },
    });
    if (!address.ok) return;
    const addressId = (address.data as { id: string }).id;
    for (let i = 0; i < opts.checkouts && Date.now() < deadline && budgetLeft(); i++) {
      // Adding merges into a line already holding the item, so the smoke only buys from a cart that
      // does not hold it: what a person left in this customer's cart is never bought or removed.
      const before = await call("cart.read", "GET", "/cart", { token });
      if (!before.ok) continue;
      const held = (before.data as { lines: { itemId: string }[] }).lines.some(
        (l) => l.itemId === opts.itemId
      );
      if (held) {
        buyerStopped = "the buyer stopped: the cart already held the smoke's item";
        return;
      }
      const line = await call("cart.add", "POST", "/cart/lines", {
        token,
        body: { itemId: opts.itemId, quantity: 1 },
      });
      if (!line.ok) continue;
      // Adding returns the cart; only the line just made for the item is checked out.
      const c = line.data as { id: string; lines: { id: string; itemId: string }[] };
      const mine = c.lines.filter((l) => l.itemId === opts.itemId).map((l) => l.id);
      const session = await call("checkout.create", "POST", "/checkout/sessions", {
        token,
        idempotent: true,
        body: { cartId: c.id, selectedLineIds: mine, mode: "COMBINED" },
      });
      if (!session.ok) continue;
      const done = await call(
        "checkout.confirm",
        "POST",
        `/checkout/sessions/${(session.data as { id: string }).id}/confirm`,
        {
          token,
          idempotent: true,
          body: {
            addressId,
            window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
            paymentMethod: "SIM_CARD_OK",
          },
        }
      );
      if (done.ok && (done.data as { state?: string }).state === "COMPLETED") orders += 1;
    }
  };

  await call("health.live", "GET", "/health/live");
  await Promise.all([buyer(), ...Array.from({ length: opts.browsers }, (_, n) => browser(n))]);
  return report(samples, orders, Date.now() - started, opts, buyerStopped);
}

function report(
  samples: Sample[],
  orders: number,
  elapsedMs: number,
  opts: LoadSmokeOptions,
  buyerStopped: string | null
) {
  const isError = (s: Sample) => s.status === 0 || s.status >= 300;
  const steps: Record<string, StepStats> = {};
  const byStep = new Map<string, Sample[]>();
  for (const s of samples) byStep.set(s.step, [...(byStep.get(s.step) ?? []), s]);
  for (const [step, list] of [...byStep].sort(([a], [b]) => a.localeCompare(b))) {
    const ms = list.map((s) => s.ms);
    steps[step] = {
      count: list.length,
      errors: list.filter(isError).length,
      p50Ms: round(percentile(ms, 50)),
      p95Ms: round(percentile(ms, 95)),
      maxMs: round(Math.max(...ms)),
    };
  }
  const errors = samples.filter(isError);
  const requests = samples.length;
  const errorRate = requests ? errors.length / requests : 1;
  const p95Ms = round(
    percentile(
      samples.map((s) => s.ms),
      95
    )
  );
  const verdict: string[] = [];
  if (errorRate > opts.budget.errorRate)
    verdict.push(`error rate ${(errorRate * 100).toFixed(2)}% is over ${opts.budget.errorRate * 100}%`);
  if (p95Ms > opts.budget.p95Ms) verdict.push(`p95 ${p95Ms} ms is over ${opts.budget.p95Ms} ms`);
  if (buyerStopped) verdict.push(buyerStopped);
  else if (opts.checkouts > 0 && orders === 0) verdict.push("the buyer placed no order");
  if (!steps["catalog.list"]) verdict.push("no shopper got past sign-in");
  return {
    requests,
    errors: errors.length,
    rateLimited: samples.filter((s) => s.status === 429).length,
    errorRate: Number(errorRate.toFixed(4)),
    p95Ms,
    orders,
    elapsedMs,
    steps,
    failures: errors.slice(0, 20).map(({ step, status }) => ({ step, status })),
    passed: verdict.length === 0,
    verdict,
  } satisfies LoadSmokeReport;
}

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

const round = (n: number) => Math.round(n * 10) / 10;
