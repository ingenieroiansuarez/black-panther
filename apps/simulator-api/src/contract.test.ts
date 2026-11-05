/* eslint-disable @typescript-eslint/no-explicit-any -- HTTP response bodies are inspected loosely in these tests. */
import { ACTOR, ITEM } from "@bp/api-client";
import {
  Actor,
  AuditEvent,
  Booking,
  Cart,
  CatalogItem,
  CheckoutSession,
  Delivery,
  ErrorEnvelope,
  EventDraft,
  EventRecord,
  InventoryPosition,
  NotificationFeed,
  Order,
  OrderTracking,
  Provider,
  SupportTicket,
  Wallet,
} from "@bp/contracts";
import { describe, expect, it } from "vitest";
import { confirm, start } from "./testing";

/**
 * Contract tests (docs/13 "Contract: OpenAPI examples and simulator parity"): what the simulator
 * sends over HTTP satisfies the published schemas the apps parse with, for every role's main reads
 * and for the error envelope. `pnpm test:contract` runs these with the OpenAPI parity tests.
 */
interface Schema {
  safeParse(v: unknown): { success: boolean; error?: { issues: { message: string }[] } };
}

describe("simulator responses satisfy the published contracts", () => {
  it("customer, partner, professional, driver, dispatcher, support and admin reads", async () => {
    const s = await start();
    await s.post("/v1/sim/reset", ACTOR.orgAdmin, { clockMode: "frozen" });
    await s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.sparkling, 1]);
    const cart = (await s.rpc(ACTOR.customerA, "customer", "getCart")).body.data;
    const cs = (
      await s.rpc(ACTOR.customerA, "customer", "createCheckout", [
        { cartId: cart.id, selectedLineIds: cart.lines.map((l: any) => l.id), mode: "COMBINED" },
        "contract-create",
      ])
    ).body.data;
    const done = (
      await s.rpc(ACTOR.customerA, "customer", "confirmCheckout", [cs.id, confirm, "contract-confirm"])
    ).body.data;
    const orderId = done.orderIds[0];
    await s.rpc(ACTOR.customerA, "customer", "openTicket", [{ orderId, message: "Missing bottle" }]);
    await s.rpc(ACTOR.orgAdmin, "ops.sim", "placeDemoOrder", ["BARTENDER"]);
    const draft = (
      await s.rpc(ACTOR.customerA, "customer", "draftEventFromPrompt", [
        "Rooftop party for 30 on Saturday",
        "en",
      ])
    ).body.data;

    const cases: [string, string, string, unknown[], Schema][] = [
      [ACTOR.customerA, "customer", "listProviders", [], Provider.array()],
      [ACTOR.customerA, "customer", "listCatalog", [], CatalogItem.array()],
      [ACTOR.customerA, "customer", "getCart", [], Cart],
      [ACTOR.customerA, "customer", "getCheckout", [cs.id], CheckoutSession],
      [ACTOR.customerA, "customer", "listOrders", [], Order.array()],
      [ACTOR.customerA, "customer", "getOrder", [orderId], Order],
      [ACTOR.customerA, "customer", "getOrderTracking", [orderId], OrderTracking],
      [ACTOR.customerA, "customer", "getEventDraft", [draft.id], EventDraft],
      [ACTOR.customerA, "customer", "listEvents", [], EventRecord.array()],
      [ACTOR.customerA, "customer", "listTickets", [], SupportTicket.array()],
      [ACTOR.customerA, "customer", "getWallet", [], Wallet],
      [ACTOR.customerA, "customer", "listNotifications", [], NotificationFeed],
      [ACTOR.partnerHarbor, "ops", "me", [], Actor],
      [ACTOR.partnerHarbor, "ops", "listOrders", [], Order.array()],
      [ACTOR.partnerHarbor, "ops", "listInventory", [], InventoryPosition.array()],
      [ACTOR.partnerHarbor, "ops", "listNotifications", [], NotificationFeed],
      [ACTOR.bartender1, "ops", "listBookings", [], Booking.array()],
      [ACTOR.driverA, "ops", "listDeliveries", [], Delivery.array()],
      [ACTOR.dispatcher, "ops", "listDeliveries", [], Delivery.array()],
      [ACTOR.support, "ops", "listTickets", [], SupportTicket.array()],
      [ACTOR.orgAdmin, "ops", "listAudit", [], AuditEvent.array()],
      [ACTOR.orgAdmin, "ops", "listTeam", [], Actor.array()],
    ];
    for (const [actor, facet, method, args, schema] of cases) {
      const r = await s.rpc(actor, facet, method, args);
      expect(r.status, `${facet}.${method}`).toBe(200);
      const parsed = schema.safeParse(r.body.data);
      expect(parsed.success, `${facet}.${method}: ${parsed.error?.issues[0]?.message ?? ""}`).toBe(true);
    }
  });

  it("every refusal uses the error envelope with a code and a correlation id", async () => {
    const s = await start();
    const refusals = [
      await s.rpc(ACTOR.customerA, "ops", "listOrders"),
      await s.rpc(ACTOR.customerA, "customer", "getOrder", ["e0000000-0000-4000-8000-0000000000ff"]),
      await s.rpc(ACTOR.customerA, "customer", "addToCart", [ITEM.sparkling, 0]),
      await s.rpc(ACTOR.customerA, "nope", "getCart"),
      await s.post("/v1/sim/reset", ACTOR.driverA, {}),
    ];
    for (const r of refusals) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(ErrorEnvelope.safeParse(r.body).success, JSON.stringify(r.body)).toBe(true);
    }
  });
});
