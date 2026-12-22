import { metrics, trace } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import type { Logger } from "./logger";

export interface TelemetryExport {
  /** Sends what is buffered; serverless calls it after each response (ADR-034 §3). */
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

/**
 * Registers OpenTelemetry providers that send traces and metrics over OTLP/HTTP to `endpoint`
 * (ADR-034). Called once per process, before the app is built, and only when an endpoint is
 * configured: without it the API's telemetry calls stay no-ops and nothing leaves the process.
 * The exporters read OTEL_EXPORTER_OTLP_HEADERS for credentials; a failed export is logged by name.
 */
export function startTelemetryExport(
  endpoint: string,
  logger: Logger,
  opts: { exportIntervalMs?: number } = {}
): TelemetryExport {
  const base = endpoint.replace(/\/+$/, "");
  const resource = resourceFromAttributes({
    "service.name": process.env.OTEL_SERVICE_NAME || "black-panther-api",
    "deployment.environment.name": process.env.NODE_ENV || "development",
  });
  const tracerProvider = new TracerProvider({
    resource,
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: `${base}/v1/traces` }) }),
    ],
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${base}/v1/metrics` }),
        exportIntervalMillis: opts.exportIntervalMs ?? 60_000,
      }),
    ],
  });
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(meterProvider);
  logger.info("telemetry export on");
  const quietly = (what: string) => (e: unknown) =>
    logger.error(`telemetry ${what} failed`, { error: (e as Error)?.name ?? "Error" });
  return {
    flush: () =>
      Promise.all([tracerProvider.forceFlush(), meterProvider.forceFlush()]).then(
        () => undefined,
        quietly("flush")
      ),
    shutdown: () =>
      Promise.all([tracerProvider.shutdown(), meterProvider.shutdown()]).then(
        () => undefined,
        quietly("shutdown")
      ),
  };
}
