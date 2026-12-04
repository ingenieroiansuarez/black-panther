import { createApp } from "./app";
import { loadConfig } from "./config";
import { Database } from "./db/database";
import { migrate } from "./db/migrate";
import { hasData, seedDemoWorld } from "./seed/demo-world";
import { Logger } from "./platform/logger";
import { expireDueSubstitutions } from "./fulfillment/substitutions.repo";
import { expireDueBookings } from "./fulfillment/fulfillment.repo";

const config = loadConfig();
const logger = new Logger();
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

// Substitution proposals whose time limit passed (REQ-SUB-01) and bookings nobody answered before
// their start (docs/05 "Booking") expire even when nobody looks at them. The outbox publisher runs
// inside the app (platform/event-hub.ts).
const sweeper = setInterval(() => {
  expireDueSubstitutions(db)
    .then((n) => n && logger.info("substitutions expired", { orders: n }))
    .catch((e: Error) => logger.error("substitution expiry failed", { error: e.name }));
  expireDueBookings(db)
    .then((n) => n && logger.info("bookings expired", { bookings: n }))
    .catch((e: Error) => logger.error("booking expiry failed", { error: e.name }));
}, 60_000);
sweeper.unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(sweeper);
    await app.close();
    await db.close();
    process.exit(0);
  });
}
