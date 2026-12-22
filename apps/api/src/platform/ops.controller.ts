import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { can } from "@bp/domain";
import type { OpsMetrics } from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { AuthGuard, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import { Telemetry } from "./telemetry";

/**
 * What the API measured, for the platform's roles (audit.read; docs/12 "Observability", ADR-034).
 * Request and live-feed counts are this instance's since it started (on Vercel, each function
 * instance counts alone); the outbox backlog and dead letters are read from the database, so they are
 * the same on every instance. The full time series goes to an OpenTelemetry collector when one is
 * configured (OTEL_EXPORTER_OTLP_ENDPOINT).
 */
@Controller("admin")
@UseGuards(AuthGuard)
export class OpsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Telemetry) private readonly telemetry: Telemetry
  ) {}

  @Get("metrics")
  async metrics(@CurrentPrincipal() p: Principal): Promise<{ data: OpsMetrics }> {
    if (!can(p.actor, "audit.read"))
      throw new ApiError("FORBIDDEN_SCOPE", "Only platform roles read the metrics");
    const { rows: backlog } = await this.db.query<{ n: string; oldest: string | null }>(
      `SELECT count(*)::text AS n,
              (extract(epoch FROM now() - min(occurred_at)) * 1000)::text AS oldest
         FROM outbox WHERE published_at IS NULL`
    );
    const { rows: dead } = await this.db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM outbox_dead_letters"
    );
    const { rows: recent } = await this.db.query<{
      position: string;
      event_id: string;
      topic: string;
      error_name: string;
      attempts: number;
      at: Date;
    }>(
      `SELECT position::text, event_id, topic, error_name, attempts, dead_lettered_at AS at
         FROM outbox_dead_letters ORDER BY position DESC LIMIT 10`
    );
    const oldest = backlog[0]?.oldest;
    return {
      data: {
        ...this.telemetry.snapshot(),
        outbox: {
          unpublished: Number(backlog[0]?.n ?? 0),
          oldestUnpublishedAgeMs: oldest == null ? null : Math.max(0, Math.round(Number(oldest))),
          deadLetters: Number(dead[0]?.n ?? 0),
          recentDeadLetters: recent.map((r) => ({
            position: Number(r.position),
            eventId: r.event_id,
            topic: r.topic,
            errorName: r.error_name,
            attempts: r.attempts,
            deadLetteredAt: r.at.toISOString(),
          })),
        },
      },
    };
  }
}
