import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { MarkNotificationsRead, Uuid } from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { parseInput } from "../http/validate";
import { AuthGuard, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./notifications.repo";

/**
 * docs/05 "Notifications" and the event timeline (M6.5c3). One feed per profile: a customer hears what
 * others did to their records, a store or professional about new work and decisions on theirs, the
 * platform's roles about what they must act on. Read state is kept per profile.
 */
@Controller()
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get("notifications")
  async list(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listNotifications(this.db, p.actor, p.membership.id) };
  }

  @Post("notifications/read")
  @HttpCode(200)
  async read(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const { upToSequence } = parseInput(MarkNotificationsRead, body);
    return { data: await repo.markNotificationsRead(this.db, p.actor, p.membership.id, upToSequence) };
  }

  @Get("events/:id/timeline")
  async timeline(@CurrentPrincipal() p: Principal, @Param("id") eventId: string) {
    if (p.actor.role !== "CUSTOMER")
      throw new ApiError("FORBIDDEN_SCOPE", "Switch to your customer profile to see your events");
    return {
      data: await repo.eventTimeline(this.db, p.actor.id, parseInput(Uuid, eventId.toLowerCase())),
    };
  }

  /** The platform journal (audit.read): published domain events, newest first. */
  @Get("admin/audit")
  async audit(@CurrentPrincipal() p: Principal, @Query("limit") limit: string | undefined) {
    const n = limit === undefined ? 100 : Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 500)
      throw new ApiError("VALIDATION_FAILED", "limit is a whole number from 1 to 500", { fields: ["limit"] });
    return { data: await repo.listAudit(this.db, p.actor, n) };
  }
}
