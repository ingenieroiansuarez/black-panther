import { parseArgs } from "node:util";
import { backupDrill } from "./backup-drill";

/**
 * pnpm --filter @bp/api backup:drill [-- --dump ./black-panther.dump]
 * Reads DATABASE_URL_UNPOOLED (or DATABASE_URL) as the database to back up; it must be a session
 * connection, such as Supabase's port 5432. DRILL_SCRATCH_URL is a server where the drill may create
 * and drop a scratch database: a local PostgreSQL is enough, since the restore only has to prove the
 * dump is complete. With --dump the dump is kept there as the backup; without it, it is deleted.
 * PG_BIN_DIR picks the folder of pg_dump and pg_restore (they must be at least the source server's
 * version, and the scratch server at least theirs).
 * Prints the report as JSON (counts and timings, never row data) and exits 1 when the drill fails.
 */
const { values } = parseArgs({ options: { dump: { type: "string" } } });
const sourceUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
const scratchServerUrl = process.env.DRILL_SCRATCH_URL;
if (!sourceUrl) throw new Error("DATABASE_URL_UNPOOLED or DATABASE_URL is required");
if (!scratchServerUrl)
  throw new Error("DRILL_SCRATCH_URL is required, for example postgres://postgres@localhost:5432/postgres");

const report = await backupDrill({
  sourceUrl,
  scratchServerUrl,
  dumpPath: values.dump,
  pgBinDir: process.env.PG_BIN_DIR || undefined,
});
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.passed ? 0 : 1;
