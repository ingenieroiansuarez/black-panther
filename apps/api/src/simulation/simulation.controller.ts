import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import { ACTOR, ITEM, SEED_ADDRESSES } from "@bp/api-client";
import type { Order } from "@bp/contracts";
import { can } from "@bp/domain";
import { z } from "zod";
import * as commerce from "../commerce/commerce.repo";
import { PAYMENT_ADAPTER, type PaymentAdapter } from "../commerce/payment-adapter";
import { Database } from "../db/database";
import { expireDueBookings } from "../fulfillment/fulfillment.repo";
import { expireDueSubstitutions } from "../fulfillment/substitutions.repo";
import { ApiError } from "../http/errors";
import { parseInput } from "../http/validate";
import { AuthGuard, CorrelationId, CurrentPrincipal } from "../identity/auth.guard";
import type { Principal } from "../identity/sessions";
import { audit } from "../platform/audit";
import { clock } from "../platform/clock";
import { EventHub } from "../platform/event-hub";
import { appendEvent } from "../platform/outbox";
import { seedDemoWorld } from "../seed/demo-world";
import { Simulation } from "./simulation";

const Minutes = z.object({
  minutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60),
});
const Fault = z.object({ kind: z.enum(["NEXT_REQUEST_TIMEOUT", "STOCK_DROP"]) });
const DemoOrder = z.object({ kind: z.enum(["DELIVERY", "BARTENDER"]) });

const clockNow = () => ({ offsetMinutes: clock.offsetMinutes(), now: clock.iso() });

/**
 * GET /sim/clock: the "now" every time-based rule reads, so the apps check a chosen date against the
 * same clock. Always mounted for anyone signed in: without the simulation it is the wall clock (offset
 * 0), and the customer apps' date checks work on any API.
 */
@Controller("sim")
@UseGuards(AuthGuard)
export class ClockController {
  @Get("clock")
  clock() {
    return { data: clockNow() };
  }
}

/**
 * The development simulation (docs/03 "Simulation", the engine's `sim` facets): the virtual clock,
 * demo orders, fault injection and a reset to the demo world.
 * Mounted only with SIMULATION=1, which config refuses in production, so none of it exists for real
 * users. As in the simulator's shared world (docs/12, docs/17), the simulation belongs to roles with
 * sim.control; reading the clock is ClockController's, mounted always.
 */
@Controller("sim")
@UseGuards(AuthGuard)
export class SimulationController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Simulation) private readonly sim: Simulation,
    @Inject(EventHub) private readonly hub: EventHub,
    @Inject(PAYMENT_ADAPTER) private readonly payments: PaymentAdapter
  ) {}

  private control(p: Principal) {
    if (!can(p.actor, "sim.control")) throw new ApiError("FORBIDDEN_SCOPE", "Simulation control only");
  }

  /** Moves the virtual clock; bookings nobody answered before their start and late proposals expire. */
  @Post("clock/advance")
  @HttpCode(200)
  async advance(@CurrentPrincipal() p: Principal, @CorrelationId() cid: string, @Body() body: unknown) {
    this.control(p);
    const { minutes } = parseInput(Minutes, body);
    await this.sim.advance(minutes);
    await this.db.tx(async (c) => {
      await audit(c, {
        actorId: p.actor.id,
        organizationId: p.actor.organizationId,
        command: "sim.advanceClock",
        outcome: "OK",
        correlationId: cid,
      });
      await appendEvent(c, {
        topic: "sim.clock_advanced",
        aggregateType: "Simulation",
        aggregateId: "clock",
        payload: { minutes },
        correlationId: cid,
      });
    });
    await expireDueBookings(this.db);
    await expireDueSubstitutions(this.db);
    return { data: clockNow() };
  }

  /** A sample order from Customer A, through the same checkout as the customer apps. */
  @Post("demo-orders")
  @HttpCode(200)
  async demoOrder(@CurrentPrincipal() p: Principal, @CorrelationId() cid: string, @Body() body: unknown) {
    this.control(p);
    const { kind } = parseInput(DemoOrder, body);
    const customer = ACTOR.customerA;
    const lines: Array<[string, number]> =
      kind === "DELIVERY"
        ? [
            [ITEM.sparkling, 2],
            [ITEM.ice, 1],
          ]
        : [[ITEM.bartender, 4]];
    for (const [itemId, quantity] of lines) await commerce.addToCart(this.db, customer, itemId, quantity);
    const cart = await commerce.getCart(this.db, customer);
    const ids = cart.lines.filter((l) => lines.some(([i]) => i === l.itemId)).map((l) => l.id);
    const done = await this.db.tx(async (c) => {
      const cs = await commerce.createCheckout(c, customer, {
        cartId: cart.id,
        selectedLineIds: ids,
        mode: ids.length === cart.lines.length ? "COMBINED" : "PARTIAL",
      });
      if (cs.state !== "AWAITING_PAYMENT")
        throw new ApiError("AVAILABILITY_CHANGED", "Demo order items are not available");
      await audit(c, {
        actorId: p.actor.id,
        organizationId: p.actor.organizationId,
        command: "sim.placeDemoOrder",
        outcome: "OK",
        correlationId: cid,
      });
      await appendEvent(c, {
        topic: "sim.demo_order",
        aggregateType: "Simulation",
        aggregateId: cs.id,
        payload: { kind },
        correlationId: cid,
      });
      return commerce.confirmCheckout(
        c,
        customer,
        cs.id,
        {
          addressId: SEED_ADDRESSES[0]!.id,
          window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
          paymentMethod: "SIM_CARD_OK",
        },
        this.payments,
        cid
      );
    });
    const orders: Order[] = [];
    for (const id of done.orderIds) orders.push(await commerce.getOrder(this.db, customer, id));
    return { data: orders };
  }

  @Post("faults")
  @HttpCode(204)
  async inject(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    this.control(p);
    await this.sim.inject(parseInput(Fault, body).kind);
  }

  /**
   * Back to the demo world: every table emptied and seeded again, the clock and faults cleared. All
   * sessions end with it, so every app signs in again; open streams are closed so they reconnect.
   */
  @Post("reset")
  @HttpCode(204)
  async reset(@CurrentPrincipal() p: Principal) {
    this.control(p);
    const epoch = await this.db.tx(async (c) => {
      // sim_state survives (ADR-032): its journal epoch tells other API instances the journal restarted.
      const { rows } = await c.query<{ t: string }>(
        "SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = current_schema() AND tablename NOT IN ('schema_migrations', 'sim_state')"
      );
      await c.query(`TRUNCATE ${rows.map((r) => r.t).join(", ")} RESTART IDENTITY CASCADE`);
      await seedDemoWorld(c);
      return this.sim.reset(c);
    });
    this.hub.reset(epoch);
  }
}
