import { createApp } from "./app";
import { loadConfig } from "./config";
import { Database } from "./db/database";
import { migrate } from "./db/migrate";
import { Logger } from "./platform/logger";

const config = loadConfig();
const logger = new Logger();
// The error's name only: a driver message can carry connection details.
const db = new Database(config.databaseUrl, (e) =>
  logger.error("database connection lost", { error: e.name })
);
const applied = await migrate(db);
if (applied.length) logger.info("migrations applied", { applied });
const app = await createApp(db, logger);
await app.listen(config.port);
logger.info("api listening", { port: config.port });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
