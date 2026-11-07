import "reflect-metadata";
import { Module, type DynamicModule, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Database } from "./db/database";
import { HealthController } from "./health/health.controller";
import { ErrorEnvelopeFilter } from "./http/error-filter";
import { requestContext } from "./http/request-context";
import { Logger } from "./platform/logger";

@Module({})
class AppModule {
  static register(db: Database, logger: Logger): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [
        { provide: Database, useValue: db },
        { provide: Logger, useValue: logger },
      ],
    };
  }
}

/**
 * Builds the API around an existing database handle. Every route lives under /v1 (contracts/openapi.yaml),
 * every response carries x-correlation-id, and every error is a docs/06 envelope.
 */
export async function createApp(db: Database, logger = new Logger()): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(db, logger), {
    logger: false,
    bodyParser: false,
  });
  app.disable("x-powered-by");
  // Request context first, so a body the parser rejects (malformed, too large) still gets a correlation id and a log line.
  app.use(requestContext(logger));
  app.useBodyParser("json", { limit: "1mb" });
  app.setGlobalPrefix("v1");
  app.useGlobalFilters(new ErrorEnvelopeFilter(logger));
  app.enableShutdownHooks();
  return app;
}
