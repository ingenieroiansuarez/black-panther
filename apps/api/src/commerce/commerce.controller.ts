import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  AddCartLine,
  ConfirmCheckout,
  CreateCheckoutSession,
  DecideCancellation,
  NewAddress,
  ResolveCheckoutIssue,
  UpdateCartLine,
  Uuid,
} from "@bp/contracts";
import type { Response } from "express";
import type { PoolClient } from "pg";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import { runIdempotent } from "../platform/idempotency";
import * as repo from "./commerce.repo";
import { wallet } from "./ledger";
import { PAYMENT_ADAPTER, type PaymentAdapter } from "./payment-adapter";
import { Simulation } from "../simulation/simulation";

/** Cart, checkout, orders and wallet belong to a signed-in customer; staff use the portal routes. */
function customerId(p: Principal): string {
  if (p.actor.role !== "CUSTOMER")
    throw new ApiError("FORBIDDEN_SCOPE", "Switch to your customer profile to shop");
  return p.actor.id;
}

const id = (v: string) => parseInput(Uuid, v.toLowerCase());

/** Optional `If-Match: 3`: when sent, the command is refused if the record changed since. */
function optionalVersion(ifMatch: string | undefined): number | undefined {
  if (ifMatch === undefined) return undefined;
  const v = Number(ifMatch.replace(/^W\//, "").replace(/"/g, "").trim());
  if (!Number.isInteger(v) || v < 1)
    throw new ApiError("VALIDATION_FAILED", "If-Match must carry the version you loaded", {
      fields: ["If-Match"],
    });
  return v;
}

/**
 * docs/06 "Cart", "Checkout", "Orders" and "Wallet" (M6.3). Commands that create orders or sessions
 * require an Idempotency-Key, so a retried request never charges or orders twice.
 */
@Controller()
@UseGuards(AuthGuard)
export class CommerceController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PAYMENT_ADAPTER) private readonly payments: PaymentAdapter,
    @Inject(Simulation) private readonly sim: Simulation
  ) {}

  /* ---------- cart ---------- */

  @Get("cart")
  async cart(@CurrentPrincipal() p: Principal) {
    return { data: await repo.getCart(this.db, customerId(p)) };
  }

  @Post("cart/lines")
  @HttpCode(200)
  async addLine(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const user = customerId(p);
    const req = parseInput(AddCartLine, body);
    return { data: await repo.addToCart(this.db, user, req.itemId.toLowerCase(), req.quantity ?? 1) };
  }

  @Patch("cart/lines/:lineId")
  async updateLine(@CurrentPrincipal() p: Principal, @Param("lineId") lineId: string, @Body() body: unknown) {
    const user = customerId(p);
    return { data: await repo.updateCartLine(this.db, user, id(lineId), parseInput(UpdateCartLine, body)) };
  }

  @Delete("cart/lines/:lineId")
  async removeLine(@CurrentPrincipal() p: Principal, @Param("lineId") lineId: string) {
    return { data: await repo.removeCartLine(this.db, customerId(p), id(lineId)) };
  }

  /* ---------- addresses ---------- */

  @Get("addresses")
  async addresses(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listAddresses(this.db, customerId(p)) };
  }

  @Post("addresses")
  async addAddress(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    const user = customerId(p);
    return { data: await repo.addAddress(this.db, user, parseInput(NewAddress, body)) };
  }

  /* ---------- checkout ---------- */

  @Post("checkout/sessions")
  async createCheckout(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() correlationId: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response
  ) {
    const user = customerId(p);
    const req = parseInput(CreateCheckoutSession, body);
    const lower = {
      ...req,
      cartId: req.cartId.toLowerCase(),
      selectedLineIds: req.selectedLineIds.map((l) => l.toLowerCase()),
    };
    return this.idempotent(res, user, key, correlationId, { op: "checkout.create", ...lower }, async (c) => ({
      status: 201,
      body: { data: await repo.createCheckout(c, user, lower, await this.sim.take("STOCK_DROP", c)) },
    }));
  }

  @Get("checkout/sessions/:id")
  async checkout(@CurrentPrincipal() p: Principal, @Param("id") sessionId: string) {
    return { data: await repo.getCheckout(this.db, customerId(p), id(sessionId)) };
  }

  @Post("checkout/sessions/:id/issues/:lineId")
  @HttpCode(200)
  async resolveIssue(
    @CurrentPrincipal() p: Principal,
    @Param("id") sessionId: string,
    @Param("lineId") lineId: string,
    @Body() body: unknown
  ) {
    const user = customerId(p);
    const { action } = parseInput(ResolveCheckoutIssue, body);
    return { data: await repo.resolveCheckoutIssue(this.db, user, id(sessionId), id(lineId), action) };
  }

  @Post("checkout/sessions/:id/confirm")
  async confirm(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() correlationId: string,
    @Param("id") sessionId: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response
  ) {
    const user = customerId(p);
    const sid = id(sessionId);
    const req = parseInput(ConfirmCheckout, body);
    const lower = { ...req, addressId: req.addressId.toLowerCase() };
    return this.idempotent(
      res,
      user,
      key,
      correlationId,
      { op: "checkout.confirm", sid, ...lower },
      async (c) => ({
        status: 200,
        body: { data: await repo.confirmCheckout(c, user, sid, lower, this.payments, correlationId) },
      })
    );
  }

  @Post("checkout/sessions/:id/cancel")
  @HttpCode(200)
  async cancelCheckout(@CurrentPrincipal() p: Principal, @Param("id") sessionId: string) {
    return { data: await repo.cancelCheckout(this.db, customerId(p), id(sessionId)) };
  }

  /* ---------- orders and wallet ---------- */

  @Get("orders")
  async orders(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listOrders(this.db, customerId(p)) };
  }

  @Get("orders/:id")
  async order(@CurrentPrincipal() p: Principal, @Param("id") orderId: string) {
    return { data: await repo.getOrder(this.db, customerId(p), id(orderId)) };
  }

  @Get("orders/:id/bookings")
  async orderBookings(@CurrentPrincipal() p: Principal, @Param("id") orderId: string) {
    return { data: await repo.listOrderBookings(this.db, customerId(p), id(orderId)) };
  }

  @Post("orders/:id/cancel-requests")
  @HttpCode(200)
  async requestCancel(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() correlationId: string,
    @Param("id") orderId: string
  ) {
    return { data: await repo.requestOrderCancel(this.db, customerId(p), id(orderId), correlationId) };
  }

  @Get("wallet")
  async wallet(@CurrentPrincipal() p: Principal) {
    const user = customerId(p);
    return { data: await this.db.tx((c) => wallet(c, user)) };
  }

  /* ---------- provider side ---------- */

  @Get("partner/orders")
  async providerOrders(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listProviderOrders(this.db, p.actor) };
  }

  @Post("partner/orders/:id/cancellation")
  @HttpCode(200)
  async decideCancellation(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() correlationId: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const version = optionalVersion(ifMatch);
    const { approve } = parseInput(DecideCancellation, body);
    return {
      data: await repo.decideCancellation(this.db, p.actor, id(orderId), approve, version, correlationId),
    };
  }

  /** Runs a command once per Idempotency-Key and answers with the stored status on a retry. */
  private async idempotent(
    res: Response,
    actorId: string,
    key: string | undefined,
    correlationId: string,
    request: unknown,
    fn: (c: PoolClient) => Promise<{ status: number; body: unknown }>
  ) {
    if (!key)
      throw new ApiError("VALIDATION_FAILED", "Idempotency-Key is required", { fields: ["Idempotency-Key"] });
    const result = await this.db.tx((c) =>
      runIdempotent(c, { actorId, key, request, correlationId }, () => fn(c))
    );
    res.status(result.status);
    if (result.replayed) res.setHeader("idempotent-replayed", "true");
    return result.body;
  }
}
