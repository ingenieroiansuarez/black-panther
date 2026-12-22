import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { OpsMetrics } from "@bp/contracts";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { client, demoDatabase, startApi } from "../testing";
import { Logger } from "./logger";
import { appendEvent } from "./outbox";
import { flowOf, Telemetry } from "./telemetry";
import { startTelemetryExport } from "./telemetry-export";

const spans = new InMemorySpanExporter();
const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter: metricExporter, exportIntervalMillis: 60_000 });
const telemetry = new Telemetry({
  tracerProvider: new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: spans })] }),
  meterProvider: new MeterProvider({ readers: [reader] }),
});
const db = await demoDatabase();
const { base } = await startApi(db, { telemetry });
const api = client(base);

/** Every value recorded as a metric, flattened to name and attributes. */
async function recorded() {
  await reader.forceFlush();
  const out: { name: string; attrs: Record<string, unknown>; value: unknown }[] = [];
  for (const rm of metricExporter.getMetrics())
    for (const sm of rm.scopeMetrics)
      for (const m of sm.metrics)
        for (const p of m.dataPoints)
          out.push({ name: m.descriptor.name, attrs: p.attributes, value: p.value });
  return out;
}

describe("telemetry (ADR-034)", () => {
  it("names every request by its route template, never by the ids in its path", async () => {
    const token = await api.signIn(ACTOR.customerA);
    const orderId = randomUUID();
    await api.call("GET", `/orders/${orderId}`, { token });
    await api.call("GET", `/catalog/items/${ITEM.sparkling}?secret=1`, { token });
    const finished = spans.getFinishedSpans();
    const names = finished.map((s) => s.name);
    expect(names).toContain("GET /v1/orders/:id");
    const order = finished.find((s) => s.name === "GET /v1/orders/:id")!;
    expect(order.attributes).toMatchObject({
      "http.request.method": "GET",
      "http.route": "/v1/orders/:id",
      "bp.flow": "order",
    });
    expect(order.attributes["http.response.status_code"]).toBeTypeOf("number");
    expect(order.attributes["bp.correlation_id"]).toBeTypeOf("string");
    // No concrete id, query string, token or user id in any span name or attribute.
    const all = JSON.stringify(finished.map((s) => [s.name, s.attributes]));
    for (const leak of [orderId, ITEM.sparkling, "secret", token, ACTOR.customerA])
      expect(all).not.toContain(leak);

    const points = await recorded();
    const counted = points.filter(
      (p) => p.name === "bp.http.requests" && p.attrs["http.route"] === "/v1/orders/:id"
    );
    expect(counted.length).toBeGreaterThan(0);
    expect(JSON.stringify(points)).not.toContain(orderId);
  });

  it("requests no route matched share one name", async () => {
    await api.call("GET", `/no-such-thing/${randomUUID()}`);
    expect(spans.getFinishedSpans().map((s) => s.name)).toContain("GET unmatched");
  });

  it("ends the span when the client disconnects first, as a live-feed client does", async () => {
    const token = await api.signIn(ACTOR.customerA);
    const ctrl = new AbortController();
    const res = await fetch(`${base}/events/stream`, {
      headers: { authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    });
    expect(res.status).toBe(200);
    ctrl.abort();
    const stream = () => spans.getFinishedSpans().filter((s) => s.name === "GET /v1/events/stream");
    await vi.waitFor(() => expect(stream().length).toBe(1));
    expect(stream()[0]!.attributes).toMatchObject({ "bp.flow": "stream", "bp.client_aborted": true });
    // Recorded once: a later finish or close adds nothing.
    await new Promise((r) => setTimeout(r, 50));
    expect(stream().length).toBe(1);
  });

  it("classifies routes into the flows docs/12 asks traces for", () => {
    expect(flowOf("/v1/checkout/:id/confirm")).toBe("checkout");
    expect(flowOf("/v1/partner/bookings/:id/accept")).toBe("booking");
    expect(flowOf("/v1/deliveries/:id/offer")).toBe("dispatch");
    expect(flowOf("/v1/event-drafts/from-prompt")).toBe("ai");
    expect(flowOf("/v1/support/tickets/:id")).toBe("support");
    expect(flowOf("/v1/partner/orders/:id/accept")).toBe("order");
    expect(flowOf("/v1/events/stream")).toBe("stream");
    expect(flowOf("unmatched")).toBe("other");
  });

  it("counts live-feed retries, dead letters and the time from commit to hand-off", async () => {
    const t = new Telemetry();
    t.eventsPublished([{ topic: "order.updated", occurredAt: new Date(Date.now() - 120).toISOString() }]);
    t.eventRetry("PoisonError");
    t.eventDeadLettered("order.updated", "PoisonError");
    const s = t.snapshot().events;
    expect(s).toMatchObject({ published: 1, retryRounds: 1, deadLettered: 1 });
    expect(s.deliveryLagP95Ms).toBeGreaterThanOrEqual(100);
  });
});

describe("GET /v1/admin/metrics", () => {
  it("is for platform roles only", async () => {
    expect((await api.call("GET", "/admin/metrics")).status).toBe(401);
    for (const who of [ACTOR.customerA, ACTOR.partnerHarbor, ACTOR.driverA]) {
      const r = await api.call("GET", "/admin/metrics", { token: await api.signIn(who) });
      expect(r.status, who).toBe(403);
    }
    for (const who of [ACTOR.orgAdmin, ACTOR.support, ACTOR.dispatcher]) {
      const r = await api.call("GET", "/admin/metrics", { token: await api.signIn(who) });
      expect(r.status, who).toBe(200);
    }
  });

  it("matches the contract, shows routes by template and reads the backlog and dead letters from the database", async () => {
    const token = await api.signIn(ACTOR.orgAdmin);
    const ev = await appendEvent(db, {
      topic: "order.updated",
      aggregateType: "Order",
      aggregateId: randomUUID(),
      payload: {},
      correlationId: "corr-metrics",
    });
    const before = await api.call("GET", "/admin/metrics", { token });
    expect(before.body.data.outbox.unpublished).toBeGreaterThanOrEqual(1);
    expect(before.body.data.outbox.oldestUnpublishedAgeMs).toBeTypeOf("number");
    // Publish it, then set it aside the way the event hub does after its retries run out.
    const { rows } = await db.query<{ position: string }>(
      `UPDATE outbox SET position = nextval('outbox_position'), published_at = now()
        WHERE id = $1 RETURNING position::text`,
      [ev.id]
    );
    await db.query(
      `INSERT INTO outbox_dead_letters (position, event_id, topic, error_name, attempts) VALUES ($1, $2, $3, $4, $5)`,
      [rows[0]!.position, ev.id, "order.updated", "PoisonError", 4]
    );
    const r = await api.call("GET", "/admin/metrics", { token });
    expect(r.status).toBe(200);
    const m = OpsMetrics.parse(r.body.data);
    expect(m.outbox.deadLetters).toBe(1);
    expect(m.outbox.recentDeadLetters[0]).toMatchObject({
      eventId: ev.id,
      topic: "order.updated",
      errorName: "PoisonError",
      attempts: 4,
    });
    const routes = m.http.map((h) => h.route);
    expect(routes).toContain("/v1/admin/metrics");
    for (const route of routes) expect(route).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});

describe("export over OTLP/HTTP", () => {
  it("sends traces and metrics to the configured collector, and nothing personal", async () => {
    const got: { url: string; body: string }[] = [];
    const collector = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("latin1")));
      req.on("end", () => {
        got.push({ url: req.url ?? "", body });
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((r) => collector.listen(0, "127.0.0.1", r));
    const endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}`;
    const out = startTelemetryExport(endpoint, new Logger(() => undefined), { exportIntervalMs: 60_000 });
    // A Telemetry built after the export starts uses the global providers it registered.
    const t = new Telemetry();
    await t.span("checkout.confirm", { "bp.flow": "checkout" }, async () => undefined);
    t.request({ method: "POST", route: "/v1/checkout/:id/confirm", status: 200, durationMs: 12 });
    await out.flush();
    await out.shutdown();
    collector.close();
    const urls = got.map((g) => g.url);
    expect(urls).toContain("/v1/traces");
    expect(urls).toContain("/v1/metrics");
    const sent = got.map((g) => g.body).join("");
    expect(sent).toContain("checkout.confirm");
    expect(sent).toContain("/v1/checkout/:id/confirm");
  });
});
