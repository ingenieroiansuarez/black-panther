import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import type { Logger } from "../platform/logger";
import { flowOf, type Telemetry } from "../platform/telemetry";

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/** The request's correlation id, set by requestContext. */
export const correlationIdOf = (res: Response): string =>
  (res.locals.correlationId as string | undefined) ?? "unknown";

/**
 * Gives every request a correlation id (the caller's, when it is a safe token, otherwise a new one),
 * echoes it in `x-correlation-id`, and logs one line when the response finishes. The line carries the
 * method, path, status and duration only: never the query string, headers or body (docs/12).
 * With telemetry, each request is also one server span and one count in the metrics, named by its
 * route template (/v1/orders/:id), never by the concrete path, which can carry ids.
 */
export function requestContext(logger: Logger, telemetry?: Telemetry) {
  return (req: Request, res: Response, next: NextFunction) => {
    const given = req.header("x-correlation-id");
    const correlationId = given && SAFE_ID.test(given) ? given : randomUUID();
    res.locals.correlationId = correlationId;
    res.setHeader("x-correlation-id", correlationId);
    const started = process.hrtime.bigint();
    const span = telemetry?.tracer.startSpan(`${req.method}`, {
      kind: SpanKind.SERVER,
      attributes: { "http.request.method": req.method, "bp.correlation_id": correlationId },
    });
    // A client that disconnects first (an SSE stream left open, a dropped request) emits `close` with
    // no `finish`; both end the request here, once.
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      const aborted = !res.writableFinished;
      const durationMs = Number((process.hrtime.bigint() - started) / 1000n) / 1000;
      logger.info("request", {
        correlationId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs,
        ...(aborted ? { aborted: true } : {}),
      });
      if (!telemetry || !span) return;
      const route = routeOf(req);
      telemetry.request({ method: req.method, route, status: res.statusCode, durationMs });
      span.updateName(`${req.method} ${route}`);
      span.setAttributes({
        "http.route": route,
        "http.response.status_code": res.statusCode,
        "bp.flow": flowOf(route),
        ...(aborted ? { "bp.client_aborted": true } : {}),
      });
      if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    };
    res.on("finish", end);
    res.on("close", end);
    next();
  };
}

/** The matched route template; requests no route matched share one name, so ids never become labels. */
function routeOf(req: Request): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof path !== "string") return "unmatched";
  return `${req.baseUrl}${path}` || path;
}
