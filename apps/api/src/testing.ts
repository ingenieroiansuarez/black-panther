/** Test helpers: each test file gets its own fresh PostgreSQL database, migrated, and dropped afterwards. */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { afterAll } from "vitest";
import { createApp } from "./app";
import { Database } from "./db/database";
import { migrate } from "./db/migrate";
import { Logger } from "./platform/logger";

/**
 * A PostgreSQL server the tests may create databases on. CI runs a PostgreSQL service; locally, run one
 * (see apps/api/README.md). Tests fail, rather than skip, when it is not reachable.
 */
export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/postgres";

export async function freshDatabase(): Promise<Database> {
  const name = `bp_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const db = new Database(url.toString());
  afterAll(async () => {
    await db.close();
    const c = new pg.Client({ connectionString: ADMIN_URL });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await c.end();
  });
  return db;
}

export async function migratedDatabase(): Promise<Database> {
  const db = await freshDatabase();
  await migrate(db);
  return db;
}

/** The API on a random port over the given database; log lines are collected instead of printed. */
export async function startApi(db: Database) {
  const lines: Record<string, unknown>[] = [];
  const app = await createApp(db, new Logger((l) => lines.push(JSON.parse(l))));
  await app.listen(0, "127.0.0.1");
  const server = app.getHttpServer() as Server;
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  afterAll(() => app.close());
  return { app, base, lines };
}
