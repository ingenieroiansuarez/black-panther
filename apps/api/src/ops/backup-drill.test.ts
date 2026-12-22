import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { ACTOR } from "@bp/api-client";
import { Database } from "../db/database";
import { migrate } from "../db/migrate";
import { ADMIN_URL, demoDatabase, freshDatabase } from "../testing";
import { backupDrill } from "./backup-drill";

const db = await demoDatabase();
const sourceUrl = (db.pool.options as { connectionString: string }).connectionString;
// CI points this at client tools matching its PostgreSQL service (ADR-035 §4).
const pgBinDir = process.env.PG_BIN_DIR;

/** Leaves a support ticket, so the drill has a row a person made, not only seed data. */
const addTicket = async () => {
  await db.query(
    `INSERT INTO support_tickets (id, customer_id, category, state, version, ai, created_at, updated_at)
     VALUES ($1, $2, 'OTHER', 'OPEN', 1, '{}', now(), now())`,
    [randomUUID(), ACTOR.customerA]
  );
};

describe("backup and restore drill (ADR-035)", () => {
  it("restores a dump into an empty database with every table's rows and every migration", async () => {
    await addTicket();
    const r = await backupDrill({ sourceUrl, scratchServerUrl: ADMIN_URL, pgBinDir });
    expect(r.mismatches).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.schema).toBe("public");
    expect(r.migrations).toBeGreaterThanOrEqual(11);
    expect(r.tables).toBeGreaterThan(20);
    expect(r.rows).toBeGreaterThan(50);
    expect(r.dumpBytes).toBeGreaterThan(0);
    // The scratch database is gone afterwards.
    const left = await db.query("SELECT datname FROM pg_database WHERE datname LIKE 'bp_drill_%'");
    expect(left.rowCount).toBe(0);
  });

  it("dumps and counts one snapshot, so writes during the drill do not make it fail", async () => {
    const r = await backupDrill({ sourceUrl, scratchServerUrl: ADMIN_URL, pgBinDir, onSnapshot: addTicket });
    expect(r.mismatches).toEqual([]);
    expect(r.passed).toBe(true);
  });

  it("fails when the restored copy is missing rows", async () => {
    const r = await backupDrill({
      sourceUrl,
      scratchServerUrl: ADMIN_URL,
      pgBinDir,
      onRestored: async (url) => {
        const c = new pg.Client({ connectionString: url });
        await c.connect();
        await c.query("DELETE FROM support_tickets");
        await c.end();
      },
    });
    expect(r.passed).toBe(false);
    expect(r.mismatches.map((m) => m.table)).toContain("support_tickets");
  });

  it("backs up the API's own schema, as on the hosted database (schema bp)", async () => {
    // Like Supabase: the API's tables live in schema bp, reached through the connection's search_path.
    const fresh = await freshDatabase();
    await fresh.query("CREATE SCHEMA bp");
    const url = new URL((fresh.pool.options as { connectionString: string }).connectionString);
    url.searchParams.set("options", "-c search_path=bp");
    const inBp = new Database(url.toString());
    try {
      await migrate(inBp);
    } finally {
      await inBp.close();
    }
    const r = await backupDrill({ sourceUrl: url.toString(), scratchServerUrl: ADMIN_URL, pgBinDir });
    expect(r.schema).toBe("bp");
    expect(r.mismatches).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.migrations).toBeGreaterThanOrEqual(11);
  });

  it("refuses, before touching anything, tools newer than the scratch server", async () => {
    // A pg_dump that says it is version 99: its dump would not restore into this server.
    const bin = await mkdtemp(join(tmpdir(), "bp-fake-pg-"));
    await writeFile(join(bin, "pg_dump"), '#!/bin/sh\necho "pg_dump (PostgreSQL) 99.0"\n');
    await chmod(join(bin, "pg_dump"), 0o755);
    await expect(backupDrill({ sourceUrl, scratchServerUrl: ADMIN_URL, pgBinDir: bin })).rejects.toThrow(
      /pg_dump 99 writes dumps PostgreSQL \d+ cannot restore/
    );
    const left = await db.query("SELECT datname FROM pg_database WHERE datname LIKE 'bp_drill_%'");
    expect(left.rowCount).toBe(0);
  });
});
