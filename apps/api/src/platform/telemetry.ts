import {
  metrics,
  SpanStatusCode,
  trace,
  type Counter,
  type Histogram,
  type MeterProvider,
  type Tracer,
  type TracerProvider,
} from "@opentelemetry/api";

/** The business flow a route belongs to (docs/12 "distributed traces for checkout, booking, dispatch, AI"). */
export type Flow =
  | "checkout"
  | "booking"
  | "dispatch"
  | "ai"
  | "support"
  | "event"
  | "catalog"
  | "order"
  | "identity"
  | "stream"
  | "health"
  | "simulation"
  | "other";

const FLOWS: [Flow, RegExp][] = [
  ["ai", /from-prompt|\/triage/],
  ["stream", /^\/v1\/events\/stream/],
  ["health", /^\/v1\/health/],
  ["identity", /^\/v1\/(auth|me)\b/],
  ["simulation", /^\/v1\/sim\//],
  ["checkout", /^\/v1\/(cart|checkout|wallet|addresses)\b/],
  ["booking", /^\/v1\/(partner\/)?bookings\b|^\/v1\/availability\b/],
  ["dispatch", /^\/v1\/(deliveries|dispatch|driver)\b/],
  ["support", /^\/v1\/(support|tickets)\b/],
  ["event", /^\/v1\/(partner\/)?(events|event-drafts|event-revisions)\b/],
  ["catalog", /^\/v1\/(catalog|providers|partner\/(catalog|inventory))\b/],
  ["order", /^\/v1\/(partner\/)?(orders|substitutions)\b/],
];

/** Classifies a route template (never a concrete path, which can carry ids). */
export const flowOf = (route: string): Flow => FLOWS.find(([, re]) => re.test(route))?.[0] ?? "other";

/** Latency samples kept per route for the in-process snapshot: enough for p50/p95 without growing. */
const SAMPLES = 200;

interface RouteStats {
  method: string;
  route: string;
  flow: Flow;
  calls: number;
  errors: number;
  samples: number[];
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! * 10) / 10;
};

/**
 * Traces and metrics for the API (docs/12 "Observability", ADR-034), through the OpenTelemetry API.
 * Without an exporter configured the OpenTelemetry calls are no-ops; this class also keeps a small
 * in-process snapshot for GET /v1/admin/metrics. Every attribute is a route template, a method, a
 * status, a flow, a topic or a count: never a concrete path, query string, body, name or message, so
 * nothing recorded here is personal data.
 */
export class Telemetry {
  readonly tracer: Tracer;
  private readonly requests: Counter;
  private readonly duration: Histogram;
  private readonly published: Counter;
  private readonly retries: Counter;
  private readonly deadLetters: Counter;
  private readonly deliveryLag: Histogram;
  private readonly startedAt = new Date();
  private readonly routes = new Map<string, RouteStats>();
  private readonly events = { published: 0, retryRounds: 0, deadLettered: 0, lag: [] as number[] };

  constructor(providers: { tracerProvider?: TracerProvider; meterProvider?: MeterProvider } = {}) {
    this.tracer = (providers.tracerProvider ?? trace.getTracerProvider()).getTracer("@bp/api");
    const meter = (providers.meterProvider ?? metrics.getMeterProvider()).getMeter("@bp/api");
    this.requests = meter.createCounter("bp.http.requests", { description: "Requests answered" });
    this.duration = meter.createHistogram("bp.http.duration", {
      description: "Time to answer a request",
      unit: "ms",
    });
    this.published = meter.createCounter("bp.events.published", {
      description: "Domain events handed to the live streams",
    });
    this.retries = meter.createCounter("bp.events.retries", {
      description: "Rounds whose audience lookup failed and will be retried (ADR-033)",
    });
    this.deadLetters = meter.createCounter("bp.events.dead_lettered", {
      description: "Events set aside after their retries ran out (ADR-033)",
    });
    this.deliveryLag = meter.createHistogram("bp.events.delivery_lag", {
      description: "From an event's commit to its hand-off to the live streams",
      unit: "ms",
    });
  }

  /** One answered request. `route` is the matched template, such as /v1/orders/:id. */
  request(r: { method: string; route: string; status: number; durationMs: number }) {
    const flow = flowOf(r.route);
    const attrs = {
      "http.request.method": r.method,
      "http.route": r.route,
      "http.response.status_code": r.status,
      "bp.flow": flow,
    };
    this.requests.add(1, attrs);
    this.duration.record(r.durationMs, attrs);
    const key = `${r.method} ${r.route}`;
    const s = this.routes.get(key) ?? {
      method: r.method,
      route: r.route,
      flow,
      calls: 0,
      errors: 0,
      samples: [],
    };
    s.calls++;
    if (r.status >= 500) s.errors++;
    s.samples.push(r.durationMs);
    if (s.samples.length > SAMPLES) s.samples.shift();
    this.routes.set(key, s);
  }

  eventsPublished(events: { topic: string; occurredAt: string }[], now = Date.now()) {
    for (const e of events) {
      const lag = Math.max(0, now - Date.parse(e.occurredAt));
      this.published.add(1, { "bp.topic": e.topic });
      this.deliveryLag.record(lag, { "bp.topic": e.topic });
      this.events.lag.push(lag);
    }
    this.events.published += events.length;
    if (this.events.lag.length > SAMPLES) this.events.lag.splice(0, this.events.lag.length - SAMPLES);
  }

  eventRetry(errorName: string) {
    this.retries.add(1, { "error.type": errorName });
    this.events.retryRounds++;
  }

  eventDeadLettered(topic: string, errorName: string) {
    this.deadLetters.add(1, { "bp.topic": topic, "error.type": errorName });
    this.events.deadLettered++;
  }

  /** Runs fn in a span; its outcome sets the span's status. Attributes follow the rules above. */
  async span<T>(name: string, attrs: Record<string, string | number>, fn: () => Promise<T>): Promise<T> {
    return this.tracer.startActiveSpan(name, { attributes: attrs }, async (span) => {
      try {
        return await fn();
      } catch (e) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.setAttribute("error.type", (e as Error).name || "Error");
        throw e;
      } finally {
        span.end();
      }
    });
  }

  /** This instance's counts since it started, for the operations team. */
  snapshot() {
    return {
      startedAt: this.startedAt.toISOString(),
      http: [...this.routes.values()]
        .map((s) => ({
          method: s.method,
          route: s.route,
          flow: s.flow,
          calls: s.calls,
          serverErrors: s.errors,
          p50Ms: pct(s.samples, 50),
          p95Ms: pct(s.samples, 95),
        }))
        .sort((a, b) => b.calls - a.calls),
      events: {
        published: this.events.published,
        retryRounds: this.events.retryRounds,
        deadLettered: this.events.deadLettered,
        deliveryLagP50Ms: pct(this.events.lag, 50),
        deliveryLagP95Ms: pct(this.events.lag, 95),
      },
    };
  }
}
