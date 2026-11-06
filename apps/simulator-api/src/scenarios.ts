import { ACTOR, ITEM, SEED_ADDRESSES, isApiError, type MockApi } from "@bp/api-client";
import type { ConfirmCheckout } from "@bp/contracts";

export interface ScenarioCheck {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface ScenarioDef {
  id: string;
  title: string;
  /** Missing domain capability, for scenarios that cannot run yet. */
  pending?: string;
  run?: (api: MockApi) => Promise<ScenarioCheck[]>;
}

const confirm = (paymentMethod: ConfirmCheckout["paymentMethod"] = "SIM_CARD_OK"): ConfirmCheckout => ({
  addressId: SEED_ADDRESSES[0]!.id,
  window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
  paymentMethod,
});

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (isApiError(e)) return e.code;
    throw e;
  }
}

function checker() {
  const checks: ScenarioCheck[] = [];
  const check = (label: string, actual: unknown, expected: unknown) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    checks.push({
      label,
      ok,
      ...(ok ? {} : { detail: `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` }),
    });
  };
  return { checks, check };
}

/** Places Customer A's rosé + ice order through the real checkout path. */
async function deliveryOrder(api: MockApi) {
  await api.addToCart(ITEM.sparkling, 2);
  const cart = await api.addToCart(ITEM.ice, 1);
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    "scn-delivery-cs"
  );
  return api.confirmCheckout(cs.id, confirm(), "scn-delivery-confirm");
}

/**
 * docs/10 scenarios as ordered commands through each actor's own authorized facade. Every step
 * is logged by the world like a click in an app, so the apps show the outcome and replay works.
 */
export const SCENARIOS: ScenarioDef[] = [
  {
    id: "E2E-001",
    title: "Customer order → partner prep → dispatch → driver pickup → delivered",
    run: async (api) => {
      const { checks, check } = checker();
      const done = await deliveryOrder(api);
      check("checkout completed", done.state, "COMPLETED");
      const harbor = api.ops(ACTOR.partnerHarbor);
      const [rose] = await harbor.listOrders();
      check("partner sees only its own order", (await harbor.listOrders()).length, 1);
      await harbor.acceptOrder(rose!.id, rose!.version);
      await harbor.startPreparing(rose!.id);
      await harbor.markReady(rose!.id);
      const dispatcher = api.ops(ACTOR.dispatcher);
      const [d] = await dispatcher.listDeliveries();
      check("delivery waits for a driver", d!.state, "UNASSIGNED");
      await dispatcher.offerDelivery(d!.id, ACTOR.driverA, d!.version);
      const driver = api.ops(ACTOR.driverA);
      await driver.acceptOffer(d!.id);
      await driver.arriveAtPickup(d!.id);
      await driver.confirmPickup(d!.id, "Sealed, count matches");
      check("customer sees the order on its way", (await api.getOrder(rose!.id)).state, "FULFILLING");
      await driver.departPickup(d!.id);
      await driver.arriveAtDropoff(d!.id);
      check(
        "simulated recipient check passes",
        (await driver.completeDelivery(d!.id, "SIM_PASSED", "Handed over")).state,
        "DELIVERED"
      );
      check("customer sees delivered", (await api.getOrder(rose!.id)).state, "FULFILLED");
      const types = (await api.ops(ACTOR.support).listAudit(200)).map((e) => e.eventType);
      check(
        "journal has the storyboard events",
        [
          "order.created",
          "order.accepted",
          "delivery.offered",
          "delivery.assigned",
          "delivery.delivered",
          "order.fulfilled",
        ].every((t) => types.includes(t)),
        true
      );
      return checks;
    },
  },
  {
    id: "E2E-002",
    title: "Multi-provider combined checkout → split orders and bookings",
    run: async (api) => {
      const { checks, check } = checker();
      await api.addToCart(ITEM.sparkling, 1);
      await api.addToCart(ITEM.ice, 1);
      const cart = await api.addToCart(ITEM.bartender, 4);
      const cs = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        "scn-002-cs"
      );
      check("one group per provider", cs.groups.length, 3);
      const done = await api.confirmCheckout(cs.id, confirm(), "scn-002-confirm");
      check("three orders", done.orderIds.length, 3);
      check(
        "professional gets a booking request",
        (await api.ops(ACTOR.bartender1).listBookings()).map((b) => b.state),
        ["PENDING_ACCEPTANCE"]
      );
      check(
        "each partner sees one order",
        [
          (await api.ops(ACTOR.partnerHarbor).listOrders()).length,
          (await api.ops(ACTOR.partnerGaslamp).listOrders()).length,
        ],
        [1, 1]
      );
      return checks;
    },
  },
  {
    id: "E2E-003",
    title: "Partial checkout → remaining cart lines preserved",
    run: async (api) => {
      const { checks, check } = checker();
      await api.addToCart(ITEM.sparkling, 1);
      const cart = await api.addToCart(ITEM.dj, 1);
      const pick = [cart.lines[0]!.id];
      const cs = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: pick, mode: "PARTIAL" },
        "scn-003-cs"
      );
      const done = await api.confirmCheckout(cs.id, confirm(), "scn-003-confirm");
      check("partially completed", done.state, "PARTIALLY_COMPLETED");
      check(
        "unselected line stays in the cart",
        (await api.getCart()).lines.map((l) => l.itemId),
        [ITEM.dj]
      );
      return checks;
    },
  },
  {
    id: "E2E-004",
    title: "Out-of-stock → AI substitute proposal → approval → recalculation",
    run: async (api) => {
      const { checks, check } = checker();
      const done = await deliveryOrder(api);
      const orders = await Promise.all(done.orderIds.map((id) => api.getOrder(id)));
      const rose = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
      const harbor = api.ops(ACTOR.partnerHarbor);
      await harbor.acceptOrder(rose.id);
      const sub = await harbor.reportShortage(rose.id, ITEM.sparkling, "Shelf count was wrong");
      check("Panther AI proposes the similar same-provider item", sub.proposedItemId, ITEM.cava);
      check(
        "nothing changes before the customer answers",
        (await api.getOrder(rose.id)).lines[0]!.itemId,
        ITEM.sparkling
      );
      check(
        "order cannot be prepared while waiting",
        await codeOf(harbor.startPreparing(rose.id)),
        "SUBSTITUTION_APPROVAL_REQUIRED"
      );
      check(
        "another partner cannot propose on this order",
        await codeOf(api.ops(ACTOR.partnerGaslamp).reportShortage(rose.id, ITEM.sparkling, "x")),
        "FORBIDDEN_SCOPE"
      );
      await api.decideSubstitution(sub.id, true, sub.version);
      const after = await api.getOrder(rose.id);
      check("approved line is swapped", after.lines[0]!.itemId, ITEM.cava);
      check("total is recalculated", after.total.minorUnits, 2 * 2800);
      check("order can move on", (await harbor.startPreparing(rose.id)).state, "PREPARING");
      return checks;
    },
  },
  {
    id: "E2E-005",
    title: "Professional manual confirmation and calendar conflict",
    run: async (api) => {
      const { checks, check } = checker();
      const admin = api.ops(ACTOR.orgAdmin);
      await admin.sim.placeDemoOrder("BARTENDER");
      await admin.sim.placeDemoOrder("BARTENDER");
      const pro = api.ops(ACTOR.bartender1);
      const [b1, b2] = await pro.listBookings();
      await pro.acceptBooking(b1!.id, b1!.version);
      check(
        "second overlapping request is refused",
        await codeOf(pro.acceptBooking(b2!.id)),
        "BOOKING_CONFLICT"
      );
      await pro.declineBooking(b2!.id, "Already booked that night");
      check("declined order is rejected", (await api.getOrder(b2!.orderId)).state, "REJECTED");
      check(
        "other partners cannot read bookings",
        await codeOf(api.ops(ACTOR.partnerHarbor).listBookings()),
        "FORBIDDEN_SCOPE"
      );
      await admin.sim.placeDemoOrder("BARTENDER");
      const pending = (await pro.listBookings()).find((b) => b.state === "PENDING_ACCEPTANCE")!;
      await admin.sim.advanceClock(180);
      check(
        "unanswered request expires on the virtual clock",
        (await pro.listBookings()).find((b) => b.id === pending.id)!.state,
        "EXPIRED"
      );
      return checks;
    },
  },
  {
    id: "E2E-006",
    title: "Event AI draft → quote → cart → checkout → bookings",
    run: async (api) => {
      const { checks, check } = checker();
      const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
      check("AI draft complete", draft.missingFields, []);
      const quote = await api.quoteEventDraft(draft.id);
      check("quote confirmable", quote.confirmable, true);
      const cart = await api.addEventDraftToCart(draft.id);
      const cs = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        "scn-006-cs"
      );
      const done = await api.confirmCheckout(cs.id, confirm(), "scn-006-confirm");
      check("event checkout completes", done.state, "COMPLETED");
      const bookings = await api.ops(ACTOR.dispatcher).listBookings();
      check("service lines become bookings", bookings.length > 0, true);
      return checks;
    },
  },
  {
    id: "E2E-007",
    title: "Event revision conflict → approval → audit",
    run: async (api) => {
      const { checks, check } = checker();
      const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
      const cart = await api.addEventDraftToCart(draft.id);
      const cs = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        "scn-007-cs"
      );
      await api.confirmCheckout(cs.id, confirm(), "scn-007-confirm");
      const [event] = await api.listEvents();
      check("checkout opens the event workspace", event?.version, 1);
      const admin = api.ops(ACTOR.orgAdmin);
      await admin.advanceEvent(event!.id, "PREPARING");
      await admin.advanceEvent(event!.id, "LIVE");
      const d = event!.details;
      const r1 = await api.proposeEventRevision(event!.id, {
        baseVersion: 1,
        details: { ...d, guestCount: d.guestCount + 10 },
        note: "Ten more guests",
      });
      const r2 = await api.proposeEventRevision(event!.id, {
        baseVersion: 1,
        details: { ...d, durationHours: d.durationHours + 1 },
        note: "One more hour",
      });
      check(
        "first approval applies on the LIVE event",
        (await admin.decideEventRevision(r1.id, true, "")).state,
        "APPLIED"
      );
      check(
        "second on the old base conflicts",
        (await admin.decideEventRevision(r2.id, true, "")).state,
        "CONFLICT"
      );
      check(
        "support cannot approve revisions",
        await codeOf(api.ops(ACTOR.support).decideEventRevision(r2.id, true, "")),
        "FORBIDDEN_SCOPE"
      );
      const rebased = await api.rebaseEventRevision(r2.id);
      await admin.decideEventRevision(rebased.id, true, "Fine by venue");
      const final = await api.getEvent(event!.id);
      check(
        "both changes survive the rebase",
        [final.details.guestCount, final.details.durationHours, final.version],
        [d.guestCount + 10, d.durationHours + 1, 3]
      );
      const journal = (await admin.listAudit(500)).map((e) => e.eventType);
      check(
        "audit trail has proposal, conflict and application",
        ["event.revision.proposed", "event.revision.conflict", "event.revision.applied"].every((t) =>
          journal.includes(t)
        ),
        true
      );
      return checks;
    },
  },
  {
    id: "E2E-008",
    title: "Driver reassignment keeps history",
    run: async (api) => {
      const { checks, check } = checker();
      await api.ops(ACTOR.driverB).setAvailability(true);
      await deliveryOrder(api);
      const harbor = api.ops(ACTOR.partnerHarbor);
      const [o] = await harbor.listOrders();
      await harbor.acceptOrder(o!.id);
      await harbor.startPreparing(o!.id);
      await harbor.markReady(o!.id);
      const dispatcher = api.ops(ACTOR.dispatcher);
      const [d] = await dispatcher.listDeliveries();
      await dispatcher.offerDelivery(d!.id, ACTOR.driverA);
      await api.ops(ACTOR.driverA).acceptOffer(d!.id);
      const re = await dispatcher.offerDelivery(d!.id, ACTOR.driverB);
      check(
        "history keeps the revoked assignment",
        re.assignments.map((a) => [a.revision, a.status]),
        [
          [1, "REVOKED"],
          [2, "OFFERED"],
        ]
      );
      check(
        "previous driver lost access",
        await codeOf(api.ops(ACTOR.driverA).arriveAtPickup(d!.id)),
        "FORBIDDEN_SCOPE"
      );
      await api.ops(ACTOR.driverB).acceptOffer(d!.id);
      check(
        "new driver can work it",
        (await api.ops(ACTOR.driverB).arriveAtPickup(d!.id)).state,
        "AT_PICKUP"
      );
      return checks;
    },
  },
  {
    id: "E2E-009",
    title: "AI support → human ticket → authorized resolution",
    run: async (api) => {
      const { checks, check } = checker();
      const done = await deliveryOrder(api);
      const order = await api.getOrder(done.orderIds[0]!);
      const t = await api.openTicket({
        orderId: order.id,
        message: "One bottle is missing from my delivery",
      });
      check(
        "Panther AI triages and hands off",
        [t.state, t.category, t.ai.requiresHuman],
        ["TRIAGED", "MISSING_ITEM", true]
      );
      const support = api.ops(ACTOR.support);
      check(
        "partners cannot read support tickets",
        await codeOf(api.ops(ACTOR.partnerHarbor).listTickets()),
        "FORBIDDEN_SCOPE"
      );
      check(
        "an unassigned agent cannot resolve",
        await codeOf(support.resolveTicket(t.id, { action: "CREDIT", amountMinor: 100, note: "x" })),
        "FORBIDDEN_SCOPE"
      );
      await support.assignTicket(t.id);
      await support.replyTicket(t.id, "Sorry about that. Which item is missing?", true);
      check(
        "customer reply returns it to the agent",
        (await api.replyTicket(t.id, "The rosé")).state,
        "ASSIGNED"
      );
      check(
        "credit above the order total is refused",
        await codeOf(
          support.resolveTicket(t.id, {
            action: "CREDIT",
            amountMinor: order.total.minorUnits + 1,
            note: "x",
          })
        ),
        "FORBIDDEN_SCOPE"
      );
      const resolved = await support.resolveTicket(t.id, {
        action: "CREDIT",
        amountMinor: 3200,
        note: "One bottle",
      });
      check(
        "authorized simulated credit resolves the ticket",
        [resolved.state, resolved.resolution?.amount?.minorUnits],
        ["RESOLVED", 3200]
      );
      check("customer closes it", (await api.closeTicket(t.id)).state, "CLOSED");
      return checks;
    },
  },
  {
    id: "E2E-010",
    title: "Injected timeout, duplicate request and payment decline recover without duplicate commitments",
    run: async (api) => {
      const { checks, check } = checker();
      const cart = await api.addToCart(ITEM.sparkling, 1);
      const cs = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        "scn-010-cs"
      );
      check(
        "declined payment fails the session",
        (await api.confirmCheckout(cs.id, confirm("SIM_CARD_DECLINE"), "scn-010-decline")).state,
        "FAILED"
      );
      check("no order after a decline", (await api.listOrders()).length, 0);
      const cs2 = await api.createCheckout(
        { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
        "scn-010-cs2"
      );
      await api.ops(ACTOR.orgAdmin).sim.injectFault("NEXT_REQUEST_TIMEOUT");
      check(
        "timed-out confirm changes nothing",
        await codeOf(api.confirmCheckout(cs2.id, confirm(), "scn-010-ok")),
        "DEPENDENCY_UNAVAILABLE"
      );
      check("still no order", (await api.listOrders()).length, 0);
      const first = await api.confirmCheckout(cs2.id, confirm(), "scn-010-ok");
      const dup = await api.confirmCheckout(cs2.id, confirm(), "scn-010-ok");
      check("duplicate confirm returns the same result", dup.orderIds, first.orderIds);
      check("exactly one order", (await api.listOrders()).length, 1);
      return checks;
    },
  },
];
