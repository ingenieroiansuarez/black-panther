import "reflect-metadata";
import { Module, type DynamicModule, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Database } from "./db/database";
import { CatalogController } from "./catalog/catalog.controller";
import { CommerceController } from "./commerce/commerce.controller";
import { FulfillmentController } from "./fulfillment/fulfillment.controller";
import { SubstitutionsController } from "./fulfillment/substitutions.controller";
import { EventsController } from "./events/events.controller";
import { SupportController } from "./support/support.controller";
import { NotificationsController } from "./notifications/notifications.controller";
import { PAYMENT_ADAPTER, SimulatedPaymentAdapter } from "./commerce/payment-adapter";
import { HealthController } from "./health/health.controller";
import { DevAuthAdapter, NoAuthAdapter, type AuthAdapter } from "./identity/auth-adapter";
import { AuthGuard } from "./identity/auth.guard";
import { AUTH_ADAPTER, IdentityController } from "./identity/identity.controller";
import { ErrorEnvelopeFilter } from "./http/error-filter";
import { requestContext } from "./http/request-context";
import { rateLimit, type RateLimits } from "./http/rate-limit";
import { Logger } from "./platform/logger";
import { EventHub } from "./platform/event-hub";
import { Telemetry } from "./platform/telemetry";
import { OpsController } from "./platform/ops.controller";
import { StreamController } from "./platform/stream.controller";
import { Simulation, simulationState } from "./simulation/simulation";
import { sweepOnRequests } from "./platform/sweeper";
import { ClockController, SimulationController } from "./simulation/simulation.controller";

@Module({})
class AppModule {
  static register(
    db: Database,
    logger: Logger,
    auth: AuthAdapter,
    hub: EventHub,
    sim: Simulation,
    telemetry: Telemetry
  ): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        IdentityController,
        CatalogController,
        CommerceController,
        FulfillmentController,
        SubstitutionsController,
        // Before EventsController, so /events/stream is not read as an event id.
        StreamController,
        EventsController,
        SupportController,
        NotificationsController,
        OpsController,
        // The clock is read by every app; without SIMULATION=1 it is the wall clock.
        ClockController,
        // Development only (SIMULATION=1): without it, the rest of /v1/sim does not exist.
        ...(sim.enabled ? [SimulationController] : []),
      ],
      providers: [
        { provide: Database, useValue: db },
        { provide: Logger, useValue: logger },
        { provide: AUTH_ADAPTER, useValue: auth },
        // Simulated money only (CLAUDE.md): a real payment provider is its own gate after M6.
        { provide: PAYMENT_ADAPTER, useValue: new SimulatedPaymentAdapter() },
        { provide: AuthGuard, useFactory: () => new AuthGuard(db) },
        { provide: EventHub, useFactory: () => hub },
        { provide: Simulation, useValue: sim },
        { provide: Telemetry, useValue: telemetry },
      ],
    };
  }
}

/**
 * Builds the API around an existing database handle. Every route lives under /v1 (contracts/openapi.yaml),
 * every response carries x-correlation-id, and every error is a docs/06 envelope.
 */
export async function createApp(
  db: Database,
  opts: {
    logger?: Logger;
    authProvider?: "dev" | "none";
    eventPollMs?: number;
    simulation?: boolean;
    corsOrigins?: string[];
    demoAccessCode?: string | null;
    rateLimits?: RateLimits;
    trustProxy?: number;
    /**
     * Serverless hosting (ADR-032): no process outlives its requests, so expiry runs on requests,
     * writes are published right after they answer, and live streams end before the host's limit.
     */
    serverless?: { streamMaxMs: number };
    /** Traces and metrics (ADR-034); a fresh one, exporting only if main registered an exporter. */
    telemetry?: Telemetry;
  } = {}
): Promise<INestApplication> {
  const logger = opts.logger ?? new Logger();
  const auth =
    opts.authProvider === "dev" ? new DevAuthAdapter(db, opts.demoAccessCode ?? null) : new NoAuthAdapter();
  // Publishes the outbox and feeds /events/stream; stopped when the app closes.
  const telemetry = opts.telemetry ?? new Telemetry();
  const hub = new EventHub(db, logger, opts.eventPollMs, telemetry);
  const sim = new Simulation(opts.simulation ?? false, db);
  if (opts.serverless) hub.streamMaxMs = opts.serverless.streamMaxMs;
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(db, logger, auth, hub, sim, telemetry),
    {
      logger: false,
      bodyParser: false,
    }
  );
  app.disable("x-powered-by");
  // The client address behind a proxy (Railway's edge), for rate limits; never trusted by default.
  if (opts.trustProxy) app.set("trust proxy", opts.trustProxy);
  // Request context first, so a body the parser rejects (malformed, too large) still gets a correlation id and a log line.
  app.use(requestContext(logger, telemetry));
  // Browser apps on other origins (ADR-029). Before the fault injector, so a preflight never uses up a fault.
  if (opts.corsOrigins?.length)
    app.enableCors({
      origin: opts.corsOrigins,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["authorization", "content-type", "idempotency-key", "if-match", "last-event-id"],
      exposedHeaders: ["x-correlation-id"],
      maxAge: 600,
    });
  if (opts.rateLimits) app.use(rateLimit(opts.rateLimits));
  // The shared virtual clock and pending faults, read before anything else uses "now".
  if (sim.enabled) app.use(simulationState(sim, logger));
  if (opts.serverless) {
    app.use(sweepOnRequests(db, logger));
    // Publish what a write committed as soon as it answers, rather than at the next poll.
    app.use((req: { method: string }, res: { on: (e: string, f: () => void) => void }, next: () => void) => {
      if (req.method !== "GET" && req.method !== "OPTIONS" && req.method !== "HEAD")
        res.on("finish", () => void hub.tick());
      next();
    });
  }
  app.useBodyParser("json", { limit: "1mb" });
  app.setGlobalPrefix("v1");
  app.useGlobalFilters(new ErrorEnvelopeFilter(logger));
  app.enableShutdownHooks();
  await hub.start();
  return app;
}
