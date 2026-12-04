import type { NextFunction, Request, Response } from "express";
import type { FaultKind } from "@bp/api-client";
import { ApiError, toEnvelope } from "../http/errors";

/**
 * The development simulation's state (docs/03 "Simulation"): faults injected from the apps'
 * simulation panels, waiting to be consumed. Only the /sim routes add faults, and those routes exist
 * only with SIMULATION=1, which config refuses in production; otherwise this never holds any.
 */
export class Simulation {
  private faults: FaultKind[] = [];

  constructor(readonly enabled: boolean) {}

  inject(kind: FaultKind) {
    this.faults.push(kind);
  }

  /** Consumes one pending fault of this kind; true if there was one. */
  take(kind: FaultKind): boolean {
    const i = this.faults.indexOf(kind);
    if (i < 0) return false;
    this.faults.splice(i, 1);
    return true;
  }

  clear() {
    this.faults = [];
  }
}

/**
 * NEXT_REQUEST_TIMEOUT: the next request to the product (not the simulation controls, not health)
 * fails as a dependency timeout before anything runs, so nothing was changed and a retry succeeds.
 */
export const timeoutFault =
  (sim: Simulation) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (/^\/v1\/(sim|health)(\/|$)/.test(req.path) || !sim.take("NEXT_REQUEST_TIMEOUT")) return next();
    const { status, body } = toEnvelope(
      new ApiError("DEPENDENCY_UNAVAILABLE", "Simulated timeout. Nothing was changed; please retry."),
      String(res.getHeader("x-correlation-id") ?? "")
    );
    res.status(status).json(body);
  };
