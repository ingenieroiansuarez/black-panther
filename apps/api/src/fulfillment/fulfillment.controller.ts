import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import {
  AdjustInventory,
  CompleteDelivery,
  DriverAvailability,
  NoteBody,
  OfferDelivery,
  ReasonBody,
  Uuid,
} from "@bp/contracts";
import { Database } from "../db/database";
import { ApiError } from "../http/errors";
import { ifMatchVersion, parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import * as repo from "./fulfillment.repo";

const id = (v: string) => parseInput(Uuid, v.toLowerCase());

const BOOKING_STEPS = ["check-in", "start", "complete"] as const;
const DRIVE_STEPS = ["arrive-pickup", "depart", "arrive-dropoff", "return"] as const;
const step = <T extends string>(steps: readonly T[], v: string): T => {
  if (!(steps as readonly string[]).includes(v)) throw new ApiError("RESOURCE_NOT_FOUND", "No such step");
  return v as T;
};

/**
 * docs/06 "Partner", "Professional", "Dispatch" and "Driver" (M6.4). Who may do what is decided by the
 * @bp/domain role matrix on the signed-in actor; `If-Match` carries the version the caller loaded.
 */
@Controller()
@UseGuards(AuthGuard)
export class FulfillmentController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /* ---------- store ---------- */

  @Post("partner/orders/:id/accept")
  @HttpCode(200)
  async accept(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return { data: await repo.acceptOrder(this.db, p.actor, id(orderId), ifMatchVersion(ifMatch), cid) };
  }

  @Post("partner/orders/:id/reject")
  @HttpCode(200)
  async reject(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { reason } = parseInput(ReasonBody, body);
    return {
      data: await repo.rejectOrder(this.db, p.actor, id(orderId), reason, ifMatchVersion(ifMatch), cid),
    };
  }

  @Post("partner/orders/:id/preparing")
  @HttpCode(200)
  async preparing(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return { data: await repo.startPreparing(this.db, p.actor, id(orderId), ifMatchVersion(ifMatch), cid) };
  }

  @Post("partner/orders/:id/ready")
  @HttpCode(200)
  async ready(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") orderId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return { data: await repo.markReady(this.db, p.actor, id(orderId), ifMatchVersion(ifMatch), cid) };
  }

  @Get("partner/inventory")
  async inventory(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listInventory(this.db, p.actor) };
  }

  @Patch("partner/inventory/:itemId")
  async adjust(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("itemId") itemId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const version = ifMatchVersion(ifMatch, true);
    const { onHand } = parseInput(AdjustInventory, body);
    return { data: await repo.adjustInventory(this.db, p.actor, id(itemId), onHand, version, cid) };
  }

  /* ---------- professional ---------- */

  @Get("partner/bookings")
  async bookings(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listBookings(this.db, p.actor) };
  }

  @Post("partner/bookings/:id/accept")
  @HttpCode(200)
  async acceptBooking(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") bookingId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return { data: await repo.acceptBooking(this.db, p.actor, id(bookingId), ifMatchVersion(ifMatch), cid) };
  }

  @Post("partner/bookings/:id/decline")
  @HttpCode(200)
  async declineBooking(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") bookingId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { reason } = parseInput(ReasonBody, body);
    return {
      data: await repo.declineBooking(this.db, p.actor, id(bookingId), reason, ifMatchVersion(ifMatch), cid),
    };
  }

  @Post("partner/bookings/:id/:step")
  @HttpCode(200)
  async workBooking(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") bookingId: string,
    @Param("step") s: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    const which = step(BOOKING_STEPS, s);
    return {
      data: await repo.workBooking(this.db, p.actor, id(bookingId), which, ifMatchVersion(ifMatch), cid),
    };
  }

  /* ---------- dispatch ---------- */

  @Get("deliveries")
  async deliveries(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listDeliveries(this.db, p.actor) };
  }

  @Get("dispatch/drivers")
  async drivers(@CurrentPrincipal() p: Principal) {
    return { data: await repo.listDrivers(this.db, p.actor) };
  }

  @Post("deliveries/:id/offers")
  @HttpCode(200)
  async offer(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { driverId } = parseInput(OfferDelivery, body);
    return {
      data: await repo.offerDelivery(
        this.db,
        p.actor,
        id(deliveryId),
        driverId.toLowerCase(),
        ifMatchVersion(ifMatch),
        cid
      ),
    };
  }

  /* ---------- driver ---------- */

  @Get("driver/status")
  async status(@CurrentPrincipal() p: Principal) {
    return { data: await repo.myStatus(this.db, p.actor) };
  }

  @Put("driver/availability")
  async availability(@CurrentPrincipal() p: Principal, @CorrelationId() cid: string, @Body() body: unknown) {
    const { online } = parseInput(DriverAvailability, body);
    return { data: await repo.setAvailability(this.db, p.actor, online, cid) };
  }

  @Post("deliveries/:id/offer/:answer")
  @HttpCode(200)
  async answer(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Param("answer") answer: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    const accept = step(["accept", "decline"] as const, answer) === "accept";
    return {
      data: await repo.answerOffer(this.db, p.actor, id(deliveryId), accept, ifMatchVersion(ifMatch), cid),
    };
  }

  @Post("deliveries/:id/pickup")
  @HttpCode(200)
  async pickup(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { note } = parseInput(NoteBody, body);
    return {
      data: await repo.confirmPickup(this.db, p.actor, id(deliveryId), note, ifMatchVersion(ifMatch), cid),
    };
  }

  @Post("deliveries/:id/complete")
  @HttpCode(200)
  async complete(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { verification, note } = parseInput(CompleteDelivery, body);
    return {
      data: await repo.completeDelivery(
        this.db,
        p.actor,
        id(deliveryId),
        verification,
        note,
        ifMatchVersion(ifMatch),
        cid
      ),
    };
  }

  @Post("deliveries/:id/exception")
  @HttpCode(200)
  async exception(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown
  ) {
    const { reason } = parseInput(ReasonBody, body);
    return {
      data: await repo.reportException(
        this.db,
        p.actor,
        id(deliveryId),
        reason,
        ifMatchVersion(ifMatch),
        cid
      ),
    };
  }

  @Post("deliveries/:id/returned")
  @HttpCode(200)
  async returned(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    return {
      data: await repo.confirmReturned(this.db, p.actor, id(deliveryId), ifMatchVersion(ifMatch), cid),
    };
  }

  /** Steps that only move the delivery on: arrive-pickup, depart, arrive-dropoff, return. */
  @Post("deliveries/:id/:step")
  @HttpCode(200)
  async drive(
    @CurrentPrincipal() p: Principal,
    @CorrelationId() cid: string,
    @Param("id") deliveryId: string,
    @Param("step") s: string,
    @Headers("if-match") ifMatch: string | undefined
  ) {
    const which = step(DRIVE_STEPS, s);
    return {
      data: await repo.driveStep(this.db, p.actor, id(deliveryId), which, ifMatchVersion(ifMatch), cid),
    };
  }
}
