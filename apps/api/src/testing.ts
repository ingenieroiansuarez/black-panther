/* eslint-disable @typescript-eslint/no-explicit-any -- HTTP response bodies are inspected loosely in tests. */
/** Test helpers: each test file gets its own fresh PostgreSQL database, migrated, and dropped afterwards. */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { afterAll } from "vitest";
import { createApp } from "./app";
import { Database } from "./db/database";
import { migrate } from "./db/migrate";
import type { Telemetry } from "./platform/telemetry";
import { Logger } from "./platform/logger";
import { seedDemoWorld } from "./seed/demo-world";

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

/** A migrated database holding the fictional demo world (the simulator's providers, actors and catalog). */
export async function demoDatabase(): Promise<Database> {
  const db = await migratedDatabase();
  await db.tx(seedDemoWorld);
  return db;
}

/** The API on a random port over the given database, with development sign-in; log lines are collected. */
export async function startApi(
  db: Database,
  opts: {
    eventPollMs?: number;
    simulation?: boolean;
    authProvider?: "dev" | "none";
    corsOrigins?: string[];
    demoAccessCode?: string | null;
    rateLimits?: { perMinute: number; signInPerMinute: number };
    trustProxy?: number;
    serverless?: { streamMaxMs: number };
    telemetry?: Telemetry;
  } = {}
) {
  const lines: Record<string, unknown>[] = [];
  const app = await createApp(db, {
    logger: new Logger((l) => lines.push(JSON.parse(l))),
    authProvider: "dev",
    ...opts,
  });
  await app.listen(0, "127.0.0.1");
  const server = app.getHttpServer() as Server;
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  afterAll(() => app.close());
  return { app, base, lines };
}

/** A tiny HTTP client for tests: JSON in and out, optional bearer token. */
export function client(base: string) {
  const call = async (
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
  ) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = (text ? JSON.parse(text) : undefined) as {
      data?: any;
      error?: { code: string; details?: any };
    };
    return { status: res.status, body: json, headers: res.headers };
  };
  const signIn = async (userId: string, membershipId?: string) => {
    const r = await call("POST", "/auth/session", { body: { provider: "dev", userId, membershipId } });
    if (r.status !== 201)
      throw new Error(`sign-in failed for ${userId}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data.token as string;
  };
  return { call, signIn };
}
