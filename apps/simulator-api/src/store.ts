import { DatabaseSync } from "node:sqlite";
import type { RpcFacet } from "@bp/api-client";

/** One state-changing call, in commit order. Replaying the log from the seed rebuilds the state. */
export interface CommandEntry {
  seq: number;
  /** Virtual "real" time the engine saw (before the simulation clock offset). */
  at: string;
  actorId: string;
  facet: RpcFacet;
  method: string;
  args: unknown[];
  outcome: string;
}

export interface WorldMeta {
  simulationId: string;
  seed: number;
  /** Generation increments on every reset, so clients can tell a fresh world from an old one. */
  generation: number;
  scenarioId: string | null;
  clockMode: "wall" | "frozen";
  baseAt: string;
  resetWall: number;
}

/**
 * Durable store for simulator worlds: metadata, the latest state snapshot, the ordered command
 * log and idempotency records. SQLite is the local single-process option docs/03 allows; the
 * PostgreSQL adapter is a later gate (ADR-019).
 */
export class Store {
  private db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS worlds (
        sim_id TEXT PRIMARY KEY, meta TEXT NOT NULL, state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS commands (
        sim_id TEXT NOT NULL, generation INTEGER NOT NULL, seq INTEGER NOT NULL, entry TEXT NOT NULL,
        PRIMARY KEY (sim_id, generation, seq)
      );
      CREATE TABLE IF NOT EXISTS idempotency (
        sim_id TEXT NOT NULL, generation INTEGER NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
        status INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY (sim_id, generation, key)
      );
    `);
  }

  loadWorld(simId: string): { meta: WorldMeta; state: string } | null {
    const row = this.db.prepare("SELECT meta, state FROM worlds WHERE sim_id = ?").get(simId) as
      { meta: string; state: string } | undefined;
    return row ? { meta: JSON.parse(row.meta) as WorldMeta, state: row.state } : null;
  }

  loadCommands(simId: string, generation: number): CommandEntry[] {
    return (
      this.db
        .prepare("SELECT entry FROM commands WHERE sim_id = ? AND generation = ? ORDER BY seq")
        .all(simId, generation) as { entry: string }[]
    ).map((r) => JSON.parse(r.entry) as CommandEntry);
  }

  /** Replaces the world (reset): new metadata and snapshot, previous generation's log kept for audit. */
  saveWorld(meta: WorldMeta, state: string) {
    this.db
      .prepare(
        "INSERT INTO worlds (sim_id, meta, state) VALUES (?, ?, ?) ON CONFLICT(sim_id) DO UPDATE SET meta = excluded.meta, state = excluded.state"
      )
      .run(meta.simulationId, JSON.stringify(meta), state);
  }

  /** Command row and resulting snapshot commit together, so a crash never splits them. */
  commit(
    meta: WorldMeta,
    entry: CommandEntry,
    state: string,
    idem?: { key: string; fingerprint: string; status: number; body: string }
  ) {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("INSERT INTO commands (sim_id, generation, seq, entry) VALUES (?, ?, ?, ?)")
        .run(meta.simulationId, meta.generation, entry.seq, JSON.stringify(entry));
      this.db.prepare("UPDATE worlds SET state = ? WHERE sim_id = ?").run(state, meta.simulationId);
      if (idem)
        this.db
          .prepare(
            "INSERT INTO idempotency (sim_id, generation, key, fingerprint, status, body) VALUES (?, ?, ?, ?, ?, ?)"
          )
          .run(meta.simulationId, meta.generation, idem.key, idem.fingerprint, idem.status, idem.body);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  findIdempotent(simId: string, generation: number, key: string) {
    return this.db
      .prepare(
        "SELECT fingerprint, status, body FROM idempotency WHERE sim_id = ? AND generation = ? AND key = ?"
      )
      .get(simId, generation, key) as { fingerprint: string; status: number; body: string } | undefined;
  }

  close() {
    this.db.close();
  }
}
