import { loadConfig } from "../config";
import { hasData, seedDemoWorld } from "../seed/demo-world";
import { Database } from "./database";
import { migrate } from "./migrate";

/**
 * Prepares the database before a serverless deployment goes live (ADR-031): applies pending
 * migrations and, with SEED_DEMO=1, loads the demo world into an empty database. Functions never
 * migrate on start. Migrations hold a session lock, so this prefers DATABASE_URL_UNPOOLED (a direct
 * connection) when the host also gives a pooled DATABASE_URL.
 */
const config = loadConfig();
const db = new Database(process.env.DATABASE_URL_UNPOOLED?.trim() || config.databaseUrl);
try {
  const applied = await migrate(db);
  console.log(JSON.stringify({ level: "info", msg: "migrations applied", applied }));
  if (config.seedDemo && !(await hasData(db))) {
    await db.tx(seedDemoWorld);
    console.log(JSON.stringify({ level: "info", msg: "demo world seeded" }));
  }
} finally {
  await db.close();
}
