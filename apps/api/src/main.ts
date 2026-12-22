import { createApp } from "./app";
import { loadConfig } from "./config";
import { Database } from "./db/database";
import { migrate } from "./db/migrate";
import { hasData, seedDemoWorld } from "./seed/demo-world";
import { Logger } from "./platform/logger";
import { sweepExpired } from "./platform/sweeper";
import { startTelemetryExport } from "./platform/telemetry-export";

const config = loadConfig();
const logger = new Logger();
// Before anything records a span or a metric (ADR-034); without an endpoint nothing is exported.
const telemetryExport = config.otlpEndpoint ? startTelemetryExport(config.otlpEndpoint, logger) : null;
// The error's name only: a driver message can carry connection details.
const db = new Database(config.databaseUrl, (e) =>
  logger.error("database connection lost", { error: e.name })
);
const applied = await migrate(db);
if (applied.length) logger.info("migrations applied", { applied });
if (config.seedDemo && !(await hasData(db))) {
  await db.tx(seedDemoWorld);
  logger.info("demo world seeded");
}
const app = await createApp(db, {
  logger,
  authProvider: config.authProvider,
  simulation: config.simulation,
  corsOrigins: config.corsOrigins,
  demoAccessCode: config.demoAccessCode,
  rateLimits: config.rateLimits,
  trustProxy: config.trustProxy,
});
await app.listen(config.port);
logger.info("api listening", { port: config.port });

// Expired substitution proposals and unanswered bookings, every minute (platform/sweeper.ts). The
// outbox publisher runs inside the app (platform/event-hub.ts).
const sweeper = setInterval(() => void sweepExpired(db, logger), 60_000);
sweeper.unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(sweeper);
    await app.close();
    await db.close();
    await telemetryExport?.shutdown();
    process.exit(0);
  });
}
