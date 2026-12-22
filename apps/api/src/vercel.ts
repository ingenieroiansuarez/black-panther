import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { Database } from "./db/database";
import { Logger } from "./platform/logger";
import { startTelemetryExport, type TelemetryExport } from "./platform/telemetry-export";

/**
 * The API as one Vercel Function (ADR-032). Each instance builds the app once and serves every
 * request it receives; the database is migrated and seeded by the build (db/setup-cli.ts), never
 * here. A failed start is retried on the next request instead of leaving the instance broken.
 */
const logger = new Logger();
type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let ready: Promise<Handler> | undefined;
let telemetryExport: TelemetryExport | null = null;

/** Vercel ends a response after 300 seconds on the Hobby plan; streams end a little earlier. */
const STREAM_MAX_MS = 280_000;

async function start(): Promise<Handler> {
  const config = loadConfig();
  // Once per instance, before the app records anything (ADR-034).
  if (config.otlpEndpoint && !telemetryExport)
    telemetryExport = startTelemetryExport(config.otlpEndpoint, logger);
  const db = new Database(config.databaseUrl, (e) =>
    logger.error("database connection lost", { error: e.name })
  );
  const app = await createApp(db, {
    logger,
    authProvider: config.authProvider,
    simulation: config.simulation,
    corsOrigins: config.corsOrigins,
    demoAccessCode: config.demoAccessCode,
    rateLimits: config.rateLimits,
    trustProxy: config.trustProxy,
    serverless: { streamMaxMs: STREAM_MAX_MS },
  });
  await app.init();
  logger.info("api ready");
  return app.getHttpAdapter().getInstance() as Handler;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  ready ??= start().catch((e: Error) => {
    ready = undefined;
    throw e;
  });
  let app: Handler;
  try {
    app = await ready;
  } catch (e) {
    // The error's name only: configuration and driver messages can carry connection details.
    logger.error("api failed to start", { error: (e as Error).name });
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        error: {
          code: "DEPENDENCY_UNAVAILABLE",
          message: "The service is starting. Please retry.",
          correlationId: randomUUID(),
        },
      })
    );
    return;
  }
  if (!telemetryExport) return app(req, res);
  // A function instance can be frozen as soon as it has answered: send what this request recorded
  // first. The answer has already gone, so the caller does not wait for it (ADR-034 §3).
  await new Promise<void>((done) => {
    res.once("close", done);
    app(req, res);
  });
  await telemetryExport.flush();
}
