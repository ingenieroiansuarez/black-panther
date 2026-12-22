import { execFile } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

/**
 * The backup and restore drill (ADR-035). Supabase's free plan keeps no backups the project can
 * restore (its docs ask free projects to export their data themselves), so the backup is ours: a
 * pg_dump of the API's schema. The drill proves that backup is usable, not only that a file exists:
 *
 * 1. Opens a repeatable-read transaction on the source and exports its snapshot.
 * 2. Dumps the API's schema at exactly that snapshot (pg_dump --snapshot), so writes that land during
 *    the drill are in neither the dump nor the counts.
 * 3. Counts every table's rows in that same snapshot.
 * 4. Restores the dump into a new, empty scratch database and counts again.
 * 5. Compares table by table, including the applied migrations, then drops the scratch database.
 *
 * It needs a session connection (Supabase's port 5432, DATABASE_URL_UNPOOLED), because a snapshot
 * lives in one session, and pg_dump at least as new as the server. Passwords reach pg_dump and
 * pg_restore through PGPASSWORD, never on the command line, and nothing it logs holds row data.
 */
export interface DrillOptions {
  /** The database to back up (a session connection, not a transaction pooler). */
  sourceUrl: string;
  /** A server where the drill may create and drop a scratch database (its maintenance database). */
  scratchServerUrl: string;
  /**
   * The folder holding pg_dump and pg_restore (PG_BIN_DIR), e.g. /usr/lib/postgresql/17/bin; the PATH
   * when left out. The tools must be at least the source server's version, and the scratch server at
   * least the tools' version: a newer pg_dump writes settings an older server refuses on restore.
   */
  pgBinDir?: string;
  /** Where the dump goes; a new temporary folder when left out. Kept only when given. */
  dumpPath?: string;
  /** Test hooks: run after the snapshot is taken, and after the restore, before the comparison. */
  onSnapshot?: () => Promise<void>;
  onRestored?: (scratchUrl: string) => Promise<void>;
}

export interface DrillReport {
  schema: string;
  serverVersion: string;
  dumpBytes: number;
  dumpMs: number;
  restoreMs: number;
  tables: number;
  rows: number;
  migrations: number;
  /** Tables whose restored row count differs from the snapshot's, or that are missing on one side. */
  mismatches: { table: string; source: number | null; restored: number | null }[];
  passed: boolean;
}

export async function backupDrill(opts: DrillOptions): Promise<DrillReport> {
  const tool = (name: string) => (opts.pgBinDir ? join(opts.pgBinDir, name) : name);
  const toolMajor = majorOf((await run(tool("pg_dump"), ["--version"])).stdout);
  const scratchMajor = await serverMajor(opts.scratchServerUrl);
  if (scratchMajor < toolMajor)
    throw new Error(
      `pg_dump ${toolMajor} writes dumps PostgreSQL ${scratchMajor} cannot restore: use a scratch server of version ${toolMajor} or newer, or tools of version ${scratchMajor} (PG_BIN_DIR)`
    );
  const workDir = opts.dumpPath ? null : await mkdtemp(join(tmpdir(), "bp-drill-"));
  const dumpFile = opts.dumpPath ?? join(workDir!, "black-panther.dump");
  const scratchName = `bp_drill_${Date.now().toString(36)}`;
  const scratchUrl = withDatabase(opts.scratchServerUrl, scratchName);
  const source = new pg.Client({ connectionString: opts.sourceUrl });
  await source.connect();
  let scratchCreated = false;
  try {
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const snapshot = (await source.query<{ s: string }>("SELECT pg_export_snapshot() AS s")).rows[0]!.s;
    const meta = await source.query<{ schema: string; version: string }>(
      "SELECT current_schema() AS schema, current_setting('server_version') AS version"
    );
    const schema = meta.rows[0]!.schema;
    const sourceMajor = majorOf(meta.rows[0]!.version);
    if (sourceMajor > toolMajor)
      throw new Error(
        `pg_dump ${toolMajor} cannot dump PostgreSQL ${sourceMajor}: use tools of version ${sourceMajor} or newer`
      );
    await opts.onSnapshot?.();

    const t0 = performance.now();
    await run(
      tool("pg_dump"),
      [
        "--format=custom",
        "--no-owner",
        "--no-privileges",
        `--snapshot=${snapshot}`,
        `--schema=${schema}`,
        `--file=${dumpFile}`,
        ...connectionArgs(opts.sourceUrl),
      ],
      { env: connectionEnv(opts.sourceUrl) }
    );
    const dumpMs = performance.now() - t0;
    const sourceCounts = await countRows(source, schema);
    await source.query("COMMIT");

    const admin = new pg.Client({ connectionString: opts.scratchServerUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${scratchName}`);
    scratchCreated = true;
    await admin.end();

    const t1 = performance.now();
    // The schema itself is in the dump; a fresh database already has "public", so that one is skipped.
    if (schema === "public") {
      const listed = await run(tool("pg_restore"), ["--list", dumpFile]);
      const keep = listed.stdout
        .split("\n")
        .filter((l) => !/ SCHEMA - public /.test(l))
        .join("\n");
      const listFile = `${dumpFile}.list`;
      await writeFile(listFile, keep);
      await restore(tool("pg_restore"), dumpFile, scratchUrl, ["--use-list", listFile]);
    } else {
      await restore(tool("pg_restore"), dumpFile, scratchUrl, []);
    }
    const restoreMs = performance.now() - t1;
    await opts.onRestored?.(scratchUrl);

    const restored = new pg.Client({ connectionString: scratchUrl });
    await restored.connect();
    const restoredCounts = await countRows(restored, schema);
    await restored.end();

    const mismatches: DrillReport["mismatches"] = [];
    for (const table of new Set([...sourceCounts.keys(), ...restoredCounts.keys()])) {
      const a = sourceCounts.get(table) ?? null;
      const b = restoredCounts.get(table) ?? null;
      if (a !== b) mismatches.push({ table, source: a, restored: b });
    }
    return {
      schema,
      serverVersion: meta.rows[0]!.version,
      dumpBytes: (await stat(dumpFile)).size,
      dumpMs: Math.round(dumpMs),
      restoreMs: Math.round(restoreMs),
      tables: sourceCounts.size,
      rows: [...sourceCounts.values()].reduce((a, b) => a + b, 0),
      migrations: sourceCounts.get("schema_migrations") ?? 0,
      mismatches: mismatches.sort((x, y) => x.table.localeCompare(y.table)),
      passed:
        mismatches.length === 0 && sourceCounts.size > 0 && (sourceCounts.get("schema_migrations") ?? 0) > 0,
    };
  } finally {
    await source.end().catch(() => undefined);
    if (scratchCreated) {
      const admin = new pg.Client({ connectionString: opts.scratchServerUrl });
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
      await admin.end();
    }
    if (workDir) await rm(workDir, { recursive: true, force: true });
  }
}

async function restore(pgRestore: string, dumpFile: string, url: string, extra: string[]) {
  await run(
    pgRestore,
    [
      "--no-owner",
      "--no-privileges",
      "--exit-on-error",
      "--single-transaction",
      ...extra,
      ...connectionArgs(url),
      dumpFile,
    ],
    { env: connectionEnv(url) }
  );
}

/** Exact row counts for every ordinary table in the schema, read in the caller's transaction. */
async function countRows(client: pg.Client, schema: string): Promise<Map<string, number>> {
  const tables = await client.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = $1 ORDER BY tablename",
    [schema]
  );
  const counts = new Map<string, number>();
  for (const { name } of tables.rows) {
    const quoted = `${pg.escapeIdentifier(schema)}.${pg.escapeIdentifier(name)}`;
    const r = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${quoted}`);
    counts.set(name, Number(r.rows[0]!.n));
  }
  return counts;
}

/** The major version in "pg_dump (PostgreSQL) 17.2" or "16.15 (Ubuntu ...)". */
function majorOf(version: string): number {
  const m = /(\d+)(?:\.\d+)?/.exec(version.replace(/^\D+/, ""));
  if (!m) throw new Error(`cannot read a PostgreSQL version from ${version.trim()}`);
  return Number(m[1]);
}

async function serverMajor(url: string): Promise<number> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return majorOf(
      (await c.query<{ v: string }>("SELECT current_setting('server_version') AS v")).rows[0]!.v
    );
  } finally {
    await c.end();
  }
}

/** The URL with another database name. */
function withDatabase(url: string, name: string) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** pg_dump and pg_restore arguments for a URL, without its password. */
function connectionArgs(url: string) {
  const u = new URL(url);
  u.password = "";
  // libpq reads %20 as a space but not "+", which URLSearchParams writes (options=-c search_path=bp).
  u.search = u.search.replace(/\+/g, "%20");
  return [`--dbname=${u.toString()}`];
}

/** The password, if any, goes through the environment so it never shows in a process list. */
function connectionEnv(url: string) {
  const password = decodeURIComponent(new URL(url).password);
  return { ...process.env, ...(password ? { PGPASSWORD: password } : {}) };
}
