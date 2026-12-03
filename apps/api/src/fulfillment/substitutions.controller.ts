import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { DecideSubstitution, ReportShortage, Uuid } from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { ifMatchVersion, parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./substitutions.repo";

const id = (v: string) => parseInput(Uuid, v.toLowerCase());

function customerId(p: Principal): string {
  if (p.actor.role !== "CUSTOMER")
    throw new ApiError("FORBIDDEN_SCOPE", "Switch to your customer profile to answer a substitution");
  return p.actor.id;
}

/**
 * docs/06 "Substitutions" and "Tracking" (M6.4b). The store reports a short item; the customer answers
 * the proposal; the customer follows the delivery. `If-Match` carries the version the caller loaded.
 */
@Controller()
@UseGuards(AuthGuard)
export class SubstitutionsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /* ---------- customer ---------- */

  @Get("substitutions")
  async mine(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listMySubstitutions(this.db, customerId(p)) };
  }

  @Post("substitutions/:id/decision")
  @HttpCode(200)
  async decide(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") subId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const version = ifMatchVersion(ifMatch);
    const { approve } = parseInput(DecideSubstitution, body);
    return { data: await repo.decideSubstitution(this.db, user, id(subId), approve, version, cid) };
  }

  @Get("orders/:id/tracking")
  async tracking(@CurrentPrincipal() p: Principal, @Param("id") orderId: string) {
    return { data: await repo.orderTracking(this.db, customerId(p), id(orderId)) };
  }

  /* ---------- store ---------- */

  @Get("partner/substitutions")
  async provider(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listProviderSubstitutions(this.db, p.actor) };
  }

  @Post("partner/orders/:id/shortages")
  @HttpCode(201)
  async shortage(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const version = ifMatchVersion(ifMatch);
    const { itemId, reason } = parseInput(ReportShortage, body);
    return {
      data: await repo.reportShortage(
        this.db,
        p.actor,
        id(orderId),
        itemId.toLowerCase(),
        reason,
        version,
        cid
      ),
    };
  }
}
