import type { NextFunction, Request, Response } from "express";
import type { Database } from "../db/database";
import { expireDueBookings } from "../fulfillment/fulfillment.repo";
import { expireDueSubstitutions } from "../fulfillment/substitutions.repo";
import type { Logger } from "./logger";

/**
 * Substitution proposals whose time limit passed (REQ-SUB-01) and bookings nobody answered before
 * their start (docs/05 "Booking") expire even when nobody looks at them. Failures are logged by
 * error name only: a driver message can carry connection details.
 */
export async function sweepExpired(db: Database, logger: Logger): Promise<void> {
  await Promise.all([
    expireDueSubstitutions(db)
      .then((n) => n && logger.info("substitutions expired", { orders: n }))
      .catch((e: Error) => logger.error("substitution expiry failed", { error: e.name })),
    expireDueBookings(db)
      .then((n) => n && logger.info("bookings expired", { bookings: n }))
      .catch((e: Error) => logger.error("booking expiry failed", { error: e.name })),
  ]);
}

/**
 * For hosts without a long-running process (serverless functions, ADR-032): the sweep runs on
 * incoming requests, at most once per interval per instance, so a demo that someone is using expires
 * what is due. Nothing is due while nobody uses it. The request waits for the sweep: work left
 * running after a response can be frozen with the instance before it commits.
 */
export function sweepOnRequests(db: Database, logger: Logger, everyMs = 60_000) {
  let last = 0;
  return async (_req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const now = Date.now();
    if (now - last >= everyMs) {
      last = now;
      await sweepExpired(db, logger);
    }
    next();
  };
}
