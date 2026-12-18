import type { NextFunction, Request, Response } from "express";
import type { FaultKind } from "@bp/api-client";
import type { Database, Queryable } from "../db/database";
import { ApiError, toEnvelope } from "../http/errors";
import { clock } from "../platform/clock";
import type { Logger } from "../platform/logger";

/**
 * The development simulation's state (docs/03 "Simulation"): the virtual clock's offset and the
 * faults injected from the apps' simulation panels, waiting to be consumed. Both live in the
 * database (sim_state, sim_faults; ADR-032), so any number of API instances, including short-lived
 * serverless ones, share them. Only the /sim routes change them, and those routes exist only with
 * SIMULATION=1, which config refuses in production; otherwise the clock stays the wall clock.
 */
export class Simulation {
  /** The newest clock state this instance has applied: within one epoch the offset only grows. */
  private seen = { epoch: -1, offset: 0 };

  constructor(
    readonly enabled: boolean,
    private readonly db?: Database
  ) {}

  /**
   * Applies a clock state read from the database unless it is older than one already applied, so a
   * slow read that started before an advance or a reset cannot move this instance's clock back.
   */
  private apply(epoch: number, offset: number): void {
    const { epoch: e, offset: o } = this.seen;
    if (epoch < e || (epoch === e && offset < o)) return;
    this.seen = { epoch, offset };
    clock.set(offset);
  }

  private get store(): Database {
    if (!this.db) throw new Error("The simulation needs a database");
    return this.db;
  }

  async inject(kind: FaultKind): Promise<void> {
    await this.store.query("INSERT INTO sim_faults (kind) VALUES ($1)", [kind]);
  }

  /**
   * Consumes one pending fault of this kind; true if there was one. Given a transaction, the fault
   * is used up only if that transaction commits. Two requests never consume the same fault.
   */
  async take(kind: FaultKind, q: Queryable = this.store): Promise<boolean> {
    if (!this.enabled) return false;
    const { rowCount } = await q.query(
      `DELETE FROM sim_faults WHERE id = (
         SELECT id FROM sim_faults WHERE kind = $1 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)`,
      [kind]
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Reads the shared clock offset into this process and, when `consume` names a fault, takes one of
   * that kind in the same round trip. Returns whether a fault was taken.
   */
  async sync(consume: FaultKind | null = null): Promise<boolean> {
    if (!this.enabled) return false;
    const { rows } = await this.store.query<{ epoch: number; offset: number; taken: number }>(
      `WITH f AS (
         DELETE FROM sim_faults WHERE id = (
           SELECT id FROM sim_faults WHERE kind = $1 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING id)
       SELECT s.journal_epoch AS epoch, s.clock_offset_minutes AS offset,
              (SELECT count(*) FROM f)::int AS taken
         FROM sim_state s WHERE s.id = 1`,
      [consume]
    );
    if (rows[0]) this.apply(rows[0].epoch, rows[0].offset);
    return (rows[0]?.taken ?? 0) > 0;
  }

  /** Moves the shared clock forward and returns the new offset. */
  async advance(minutes: number): Promise<number> {
    const { rows } = await this.store.query<{ epoch: number; offset: number }>(
      `UPDATE sim_state SET clock_offset_minutes = clock_offset_minutes + $1 WHERE id = 1
       RETURNING journal_epoch AS epoch, clock_offset_minutes AS offset`,
      [minutes]
    );
    const row = rows[0] ?? { epoch: this.seen.epoch, offset: 0 };
    this.apply(row.epoch, row.offset);
    return row.offset;
  }

  /**
   * After the demo world is reset: the clock back to the wall clock, no pending faults, and a new
   * journal epoch so every instance's event hub starts over. Returns the new epoch.
   */
  async reset(q: Queryable = this.store): Promise<number> {
    await q.query("DELETE FROM sim_faults");
    const { rows } = await q.query<{ epoch: number }>(
      "UPDATE sim_state SET clock_offset_minutes = 0, journal_epoch = journal_epoch + 1 WHERE id = 1 RETURNING journal_epoch AS epoch"
    );
    const epoch = rows[0]?.epoch ?? 0;
    this.seen = { epoch, offset: 0 };
    clock.reset();
    return epoch;
  }
}

/**
 * Before each request (SIMULATION=1 only): reads the shared clock offset and, for requests to the
 * product (not the simulation controls, not health), consumes a pending NEXT_REQUEST_TIMEOUT fault.
 * With one, the request fails as a dependency timeout before anything runs, so nothing was changed
 * and a retry succeeds. If the database cannot be read, the request goes on with the last offset
 * seen; the route reports the outage itself.
 */
export const simulationState =
  (sim: Simulation, logger: Logger) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Health checks never touch the simulation, so they answer even when the database is down.
    if (/^\/v1\/health(\/|$)/.test(req.path)) return next();
    const product = !/^\/v1\/sim(\/|$)/.test(req.path);
    let timedOut = false;
    try {
      timedOut = await sim.sync(product ? "NEXT_REQUEST_TIMEOUT" : null);
    } catch (e) {
      logger.error("simulation state unavailable", { error: (e as Error).name });
    }
    if (!timedOut) return next();
    const { status, body } = toEnvelope(
      new ApiError("DEPENDENCY_UNAVAILABLE", "Simulated timeout. Nothing was changed; please retry."),
      String(res.getHeader("x-correlation-id") ?? "")
    );
    res.status(status).json(body);
  };
