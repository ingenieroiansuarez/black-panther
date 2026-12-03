import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, UseGuards } from "@nestjs/common";
import { AgentTicketReply, OpenTicket, ResolveTicket, TicketMessageBody, Uuid } from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { ifMatchVersion, parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./support.repo";

const id = (v: string) => parseInput(Uuid, v.toLowerCase());

function customerId(p: Principal): string {
  if (p.actor.role !== "CUSTOMER")
    throw new ApiError("FORBIDDEN_SCOPE", "Switch to your customer profile to ask for help");
  return p.actor.id;
}

/**
 * docs/06 "Support" (M6.5c1). The customer opens a request about an order or anything else, talks
 * with support and closes or reopens it; support assigns, replies and resolves, with a simulated credit
 * capped per order (ticket.read, ticket.work, ticket.resolve).
 */
@Controller()
@UseGuards(AuthGuard)
export class SupportController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /* ---------- the customer ---------- */

  @Get("tickets")
  async list(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listMyTickets(this.db, customerId(p)) };
  }

  @Post("tickets")
  @HttpCode(200)
  async open(@CurrentPrincipal() p: Principal, @CorrelationId() cid: string, @Body() body: unknown) {
    const user = customerId(p);
    const req = parseInput(OpenTicket, body);
    const orderId = req.orderId ? req.orderId.toLowerCase() : null;
    return { data: await repo.openTicket(this.db, user, { orderId, message: req.message }, cid) };
  }

  @Get("tickets/:id")
  async get(@CurrentPrincipal() p: Principal, @Param("id") ticketId: string) {
    return { data: await repo.getMyTicket(this.db, customerId(p), id(ticketId)) };
  }

  @Post("tickets/:id/messages")
  @HttpCode(200)
  async reply(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const { message } = parseInput(TicketMessageBody, body);
    return { data: await repo.replyMyTicket(this.db, user, id(ticketId), message, cid) };
  }

  @Post("tickets/:id/solved")
  @HttpCode(200)
  async solved(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string
  ) {
    return { data: await repo.markMyTicketSolved(this.db, customerId(p), id(ticketId), cid) };
  }

  @Post("tickets/:id/close")
  @HttpCode(200)
  async close(@CurrentPrincipal() p: Principal, @CorrelationId() cid: string, @Param("id") ticketId: string) {
    return { data: await repo.closeMyTicket(this.db, customerId(p), id(ticketId), cid) };
  }

  @Post("tickets/:id/reopen")
  @HttpCode(200)
  async reopen(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const { message } = parseInput(TicketMessageBody, body);
    return { data: await repo.reopenMyTicket(this.db, user, id(ticketId), message, cid) };
  }

  /* ---------- support ---------- */

  @Get("support/tickets")
  async queue(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listOpsTickets(this.db, p.actor) };
  }

  @Get("support/tickets/:id")
  async ticket(@CurrentPrincipal() p: Principal, @Param("id") ticketId: string) {
    return { data: await repo.getOpsTicket(this.db, p.actor, id(ticketId)) };
  }

  @Post("support/tickets/:id/assign")
  @HttpCode(200)
  async assign(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return { data: await repo.assignTicket(this.db, p.actor, id(ticketId), ifMatchVersion(ifMatch), cid) };
  }

  @Post("support/tickets/:id/messages")
  @HttpCode(200)
  async agentReply(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { message, waitForCustomer } = parseInput(AgentTicketReply, body);
    return {
      data: await repo.replyOpsTicket(
        this.db,
        p.actor,
        id(ticketId),
        message,
        waitForCustomer,
        ifMatchVersion(ifMatch),
        cid
      ),
    };
  }

  @Post("support/tickets/:id/resolve")
  @HttpCode(200)
  async resolve(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") ticketId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const res = parseInput(ResolveTicket, body);
    return {
      data: await repo.resolveTicket(
        this.db,
        p.actor,
        id(ticketId),
        {
          action: res.action,
          ...(res.amountMinor !== undefined ? { amountMinor: res.amountMinor } : {}),
          note: res.note,
        },
        ifMatchVersion(ifMatch),
        cid
      ),
    };
  }
}
