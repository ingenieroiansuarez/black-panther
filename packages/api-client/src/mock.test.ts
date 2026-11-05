import { describe, expect, it } from "vitest";
import { createMockApi, ITEM, SEED_ADDRESSES, isApiError, type CustomerApi } from "./index";

const NOW = new Date("2026-11-05T20:00:00Z");
const confirm = (paymentMethod: "SIM_CARD_OK" | "SIM_CARD_DECLINE" = "SIM_CARD_OK") => ({
  addressId: SEED_ADDRESSES[0]!.id,
  window: { kind: "ASAP" as const, timeZone: "America/Los_Angeles" as const },
  paymentMethod,
});

async function filledCart(api: CustomerApi) {
  await api.addToCart(ITEM.sparkling, 2);
  await api.addToCart(ITEM.ice, 1);
  return api.addToCart(ITEM.bartender, 4);
}

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (isApiError(e)) return e.code;
    throw e;
  }
  return "OK";
}

describe("mock CustomerApi", () => {
  it("is deterministic for the same seed", async () => {
    const a = createMockApi({ seed: 7, now: () => NOW });
    const b = createMockApi({ seed: 7, now: () => NOW });
    expect(await filledCart(a)).toEqual(await filledCart(b));
  });

  it("E2E-002: combined multi-provider checkout splits into one order per provider", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await filledCart(api);
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "key-combined-1"
    );
    expect(cs.groups).toHaveLength(3);
    const done = await api.confirmCheckout(cs.id, confirm(), "confirm-1");
    expect(done.state).toBe("COMPLETED");
    expect(done.orderIds).toHaveLength(3);
    expect((await api.getCart()).lines).toHaveLength(0);
    expect((await api.getItem(ITEM.sparkling)).available).toBe(38);
  });

  it("E2E-003: partial checkout keeps unselected lines; retries never duplicate orders", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await filledCart(api);
    const pick = [cart.lines[0]!.id];
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: pick, mode: "PARTIAL" },
      "key-partial-1"
    );
    expect(
      await api.createCheckout({ cartId: cart.id, selectedLineIds: pick, mode: "PARTIAL" }, "key-partial-1")
    ).toEqual(cs);
    const first = await api.confirmCheckout(cs.id, confirm(), "confirm-partial");
    const retry = await api.confirmCheckout(cs.id, confirm(), "confirm-partial");
    expect(retry).toEqual(first);
    expect(first.state).toBe("PARTIALLY_COMPLETED");
    expect(await api.listOrders()).toHaveLength(1);
    expect((await api.getCart()).lines.map((l) => l.id)).toEqual(cart.lines.slice(1).map((l) => l.id));
  });

  it("rejects reusing an idempotency key for a different request", async () => {
    const api = createMockApi();
    const cart = await filledCart(api);
    await api.createCheckout(
      { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "PARTIAL" },
      "key-reuse-1"
    );
    expect(
      await code(
        api.createCheckout(
          { cartId: cart.id, selectedLineIds: [cart.lines[1]!.id], mode: "PARTIAL" },
          "key-reuse-1"
        )
      )
    ).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("E2E-010: payment decline leaves the cart intact and creates no orders", async () => {
    const api = createMockApi();
    const cart = await filledCart(api);
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "key-decline-1"
    );
    const out = await api.confirmCheckout(cs.id, confirm("SIM_CARD_DECLINE"), "confirm-decline");
    expect(out).toMatchObject({ state: "FAILED", failureCode: "PAYMENT_SIMULATED_DECLINE" });
    expect(await api.listOrders()).toHaveLength(0);
    expect((await api.getCart()).lines).toHaveLength(3);
  });

  it("E2E-010: an injected timeout changes nothing and the retry succeeds", async () => {
    const api = createMockApi();
    await api.sim.injectFault("NEXT_REQUEST_TIMEOUT");
    expect(await code(api.addToCart(ITEM.ice))).toBe("DEPENDENCY_UNAVAILABLE");
    expect((await api.getCart()).lines).toHaveLength(0);
    expect((await api.addToCart(ITEM.ice)).lines).toHaveLength(1);
  });

  it("stock drops mid-checkout: requires explicit customer action, never silent change", async () => {
    const api = createMockApi();
    const cart = await filledCart(api);
    await api.sim.injectFault("STOCK_DROP");
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "key-stock-1"
    );
    expect(cs.state).toBe("REQUIRES_ACTION");
    const issue = cs.issues[0]!;
    expect((await api.getCart()).lines.find((l) => l.id === issue.lineId)!.quantity).toBe(2);
    expect((await api.confirmCheckout(cs.id, confirm(), "confirm-stock")).state).toBe("REQUIRES_ACTION");
    const fixed = await api.resolveCheckoutIssue(cs.id, issue.lineId, "ACCEPT_AVAILABLE");
    expect(fixed.state).toBe("AWAITING_PAYMENT");
    expect((await api.getCart()).lines.find((l) => l.id === issue.lineId)!.quantity).toBe(issue.available);
    expect((await api.confirmCheckout(cs.id, confirm(), "confirm-stock-2")).state).toBe("COMPLETED");
  });

  it("orders advance step by step, and cancel is state-gated", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await api.addToCart(ITEM.ice);
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "COMBINED" },
      "key-order-1"
    );
    const { orderIds } = await api.confirmCheckout(cs.id, confirm(), "confirm-order-1");
    const id = orderIds[0]!;
    for (let i = 0; i < 4; i++) await api.sim.advanceOrders();
    expect((await api.getOrder(id)).state).toBe("FULFILLING");
    expect(await code(api.requestOrderCancel(id))).toBe("INVALID_TRANSITION");
    await api.sim.advanceOrders();
    const o = await api.getOrder(id);
    expect(o.state).toBe("FULFILLED");
    expect(o.history).toHaveLength(6);
  });

  it("validates scheduled windows and addresses", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await api.addToCart(ITEM.ice);
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "COMBINED" },
      "key-window-1"
    );
    const past = {
      ...confirm(),
      window: {
        kind: "SCHEDULED" as const,
        start: "2026-11-05T19:00:00Z",
        timeZone: "America/Los_Angeles" as const,
      },
    };
    expect(await code(api.confirmCheckout(cs.id, past, "confirm-w1"))).toBe("VALIDATION_FAILED");
    expect(await code(api.addAddress({ label: "x", line1: "y", city: "San Diego", postalCode: "ABC" }))).toBe(
      "VALIDATION_FAILED"
    );
  });

  it("E2E-006 (API part): AI draft → missing fields → completed draft → quote → cart", async () => {
    const api = createMockApi({ now: () => NOW });
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    expect(d).toMatchObject({ source: "AI", guestCount: 30, venue: "Rooftop", missingFields: [] });
    expect(d.items.length).toBeGreaterThan(0);
    const q = await api.quoteEventDraft(d.id);
    expect(q.confirmable).toBe(true);
    expect(q.total.minorUnits).toBe(q.lines.reduce((n, l) => n + l.total.minorUnits, 0));
    const cart = await api.addEventDraftToCart(d.id);
    expect(cart.lines.length).toBe(d.items.length);

    const vague = await api.draftEventFromPrompt("a fun party", "en");
    expect(vague.missingFields).toEqual(["title", "dateTime", "guestCount", "venue"]);
    expect(await code(api.addEventDraftToCart(vague.id))).toBe("VALIDATION_FAILED");
  });

  it("a terminal checkout cannot be confirmed again with a new key", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await api.addToCart(ITEM.sparkling, 1);
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "COMBINED" },
      "key-terminal-1"
    );
    expect((await api.confirmCheckout(cs.id, confirm("SIM_CARD_DECLINE"), "confirm-terminal-1")).state).toBe(
      "FAILED"
    );
    expect(await code(api.confirmCheckout(cs.id, confirm(), "confirm-terminal-2"))).toBe(
      "INVALID_TRANSITION"
    );
    const cancelled = await api.cancelCheckout(
      (
        await api.createCheckout(
          { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "COMBINED" },
          "key-terminal-2"
        )
      ).id
    );
    expect(await code(api.confirmCheckout(cancelled.id, confirm(), "confirm-terminal-3"))).toBe(
      "INVALID_TRANSITION"
    );
    expect(await api.listOrders()).toHaveLength(0);
  });

  it("removing the only line with a stock issue cancels the checkout", async () => {
    const api = createMockApi({ now: () => NOW });
    const cart = await api.addToCart(ITEM.sparkling, 1);
    await api.sim.injectFault("STOCK_DROP");
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: [cart.lines[0]!.id], mode: "COMBINED" },
      "key-last-line-1"
    );
    expect(cs.state).toBe("REQUIRES_ACTION");
    const next = await api.resolveCheckoutIssue(cs.id, cart.lines[0]!.id, "REMOVE");
    expect(next.state).toBe("CANCELLED");
    expect(next.selectedLineIds).toEqual([cart.lines[0]!.id]);
    expect((await api.getCart()).lines).toHaveLength(0);
  });

  it("never silently caps quoted event quantities above the cart line limit", async () => {
    const api = createMockApi({ now: () => NOW });
    const d = await api.newEventDraft({});
    const saved = await api.saveEventDraft({
      ...d,
      title: "Big night",
      dateTime: "2027-01-15T04:00:00.000Z",
      guestCount: 500,
      venue: "Rooftop",
      items: [{ kind: "SERVICE", referenceId: ITEM.bartender, quantity: 156 }],
    });
    const q = await api.quoteEventDraft(saved.id);
    expect(q.overLimit).toEqual([ITEM.bartender]);
    expect(q.confirmable).toBe(false);
    expect(await code(api.addEventDraftToCart(saved.id))).toBe("VALIDATION_FAILED");
    expect((await api.getCart()).lines).toHaveLength(0);
  });

  it("persists through storage and restores", async () => {
    let saved: string | null = null;
    const storage = { load: () => saved, save: (x: string) => void (saved = x) };
    const a = createMockApi({ storage });
    await a.addToCart(ITEM.ice, 3);
    const b = createMockApi({ storage });
    expect((await b.getCart()).lines[0]!.quantity).toBe(3);
  });
});
