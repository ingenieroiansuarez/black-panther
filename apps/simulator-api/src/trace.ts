import type { Role } from "@bp/contracts";

/**
 * Observability for the simulator (docs/12 "Observability"): one span per RPC call, kept in a
 * bounded ring and optionally written as a JSON log line. A span names the method, the business
 * flow it belongs to, the actor's role and the outcome; it never carries arguments, names,
 * addresses, messages or prompts, so it holds no personal data by construction.
 */
export type Flow =
  "checkout" | "booking" | "dispatch" | "ai" | "support" | "event" | "catalog" | "order" | "other";

export interface TraceSpan {
  /** Same value as the `correlationId` of an error envelope and the `x-correlation-id` header. */
  traceId: string;
  name: string;
  flow: Flow;
  actorRole: Role | "UNKNOWN";
  simulationId: string;
  generation: number;
  startedAt: string;
  durationMs: number;
  outcome: string;
  replayed: boolean;
  /** Journal events this call appended, by sequence and type only. */
  journal: { from: number; to: number; types: string[] } | null;
}

const FLOWS: [Flow, RegExp][] = [
  ["ai", /^(draftEventFromPrompt|suggest|triage)/],
  [
    "checkout",
    /^(createCheckout|confirmCheckout|revalidateCheckout|getCheckout|.*Cart.*|addToCart|removeFromCart|updateCartLine)/,
  ],
  ["booking", /Booking/],
  [
    "dispatch",
    /^(offerDelivery|acceptOffer|declineOffer|arriveAt|confirmPickup|departPickup|completeDelivery|reportException|startReturn|confirmReturned|setAvailability|myStatus|listDeliveries|listDrivers)/,
  ],
  ["support", /Ticket/],
  ["event", /Event/],
  ["catalog", /Listing|Catalog|Inventory|Item/],
  ["order", /Order|Substitution|Shortage|Cancellation|markReady|startPreparing/],
];

export const flowOf = (method: string): Flow => FLOWS.find(([, re]) => re.test(method))?.[0] ?? "other";

const RING = 500;

export class Tracer {
  private spans: TraceSpan[] = [];
  constructor(private readonly log: (line: string) => void = () => {}) {}

  record(span: TraceSpan) {
    this.spans.push(span);
    if (this.spans.length > RING) this.spans.splice(0, this.spans.length - RING);
    this.log(JSON.stringify({ level: span.outcome === "OK" ? "info" : "warn", msg: "rpc", ...span }));
  }

  recent(limit = 100): TraceSpan[] {
    return this.spans.slice(-Math.max(1, Math.min(limit, RING))).reverse();
  }

  clear() {
    this.spans = [];
  }

  /** Counts, error rate and latency percentiles per method and per flow. */
  metrics() {
    const pct = (xs: number[], p: number) => {
      if (!xs.length) return 0;
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
    };
    const group = (key: (s: TraceSpan) => string) => {
      const by = new Map<string, TraceSpan[]>();
      for (const s of this.spans) by.set(key(s), [...(by.get(key(s)) ?? []), s]);
      return [...by.entries()]
        .map(([k, xs]) => ({
          key: k,
          calls: xs.length,
          errors: xs.filter((x) => x.outcome !== "OK").length,
          replayed: xs.filter((x) => x.replayed).length,
          p50Ms: pct(
            xs.map((x) => x.durationMs),
            50
          ),
          p95Ms: pct(
            xs.map((x) => x.durationMs),
            95
          ),
        }))
        .sort((a, b) => b.calls - a.calls);
    };
    return { window: this.spans.length, byFlow: group((s) => s.flow), byMethod: group((s) => s.name) };
  }
}
