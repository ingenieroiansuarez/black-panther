import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Logger } from "../platform/logger";

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/** The request's correlation id, set by requestContext. */
export const correlationIdOf = (res: Response): string =>
  (res.locals.correlationId as string | undefined) ?? "unknown";

/**
 * Gives every request a correlation id (the caller's, when it is a safe token, otherwise a new one),
 * echoes it in `x-correlation-id`, and logs one line when the response finishes. The line carries the
 * method, path, status and duration only: never the query string, headers or body (docs/12).
 */
export function requestContext(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction) => {
    const given = req.header("x-correlation-id");
    const correlationId = given && SAFE_ID.test(given) ? given : randomUUID();
    res.locals.correlationId = correlationId;
    res.setHeader("x-correlation-id", correlationId);
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      logger.info("request", {
        correlationId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - started) / 1000n) / 1000,
      });
    });
    next();
  };
}
