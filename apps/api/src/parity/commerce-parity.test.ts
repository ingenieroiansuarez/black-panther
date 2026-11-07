import { ACTOR, ACTORS, CATALOG, ITEM, PROVIDERS, SEED_ADDRESSES } from "@bp/api-client";
import type { Order } from "@bp/contracts";
import { apiBackend, memoryBackend, simulatorBackend, type Backend, type Outcome } from "./backends";

const ASAP = { kind: "ASAP", timeZone: "America/Los_Angeles" } as const;
const ADDRESS = SEED_ADDRESSES[0]!.id;
const HARBOR = PROVIDERS[0]!.id;

const ok = <T>(o: Outcome<T>): T => {
  if ("error" in o) throw new Error(`expected success, got ${o.error}`);
  return o.ok;
};

/** Orders created together share a time, so their order is fixed by provider before comparing. */
const byProvider = (o: Outcome<Order[]>): Outcome<Order[]> =>
  "ok" in o ? { ok: [...o.ok].sort((a, b) => a.providerId.localeCompare(b.providerId)) } : o;

/**
 * Cart, checkout, orders, bookings, refunds and the provider's cancellation decision, as Customer A
 * and the providers see them. Every step's answer is recorded and compared across the three backends.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  const lineOf = (cart: { lines: { id: string; itemId: string }[] }, itemId: string) =>
    cart.lines.find((l) => l.itemId === itemId)!.id;

  t.emptyCart = await b.cart();
  await b.addToCart(ITEM.sparkling, 2);
  await b.addToCart(ITEM.tonic);
  await b.addToCart(ITEM.bartender, 3);
  t.added = await b.addToCart(ITEM.dj, 2);
  t.package = await b.addToCart(ITEM.rooftop);
  t.soldOut = await b.addToCart(ITEM.champagne);
  const cart = ok(await b.cart());
  t.raised = await b.updateCartLine(lineOf(cart, ITEM.tonic), { quantity: 3 });
  t.zero = await b.updateCartLine(lineOf(cart, ITEM.tonic), { quantity: 0 });
  t.removeUnknown = await b.removeCartLine("f0000000-0000-4000-8000-000000000999");

  const selected = [ITEM.sparkling, ITEM.tonic, ITEM.dj].map((i) => lineOf(cart, i));
  const start = async (key: string) =>
    b.createCheckout({ cartId: cart.id, selectedLineIds: selected, mode: "PARTIAL" }, key);
  const s1 = await start("parity-create-1");
  t.session = s1;
  t.declined = await b.confirmCheckout(
    ok(s1).id,
    { addressId: ADDRESS, window: ASAP, paymentMethod: "SIM_CARD_DECLINE" },
    "parity-confirm-1"
  );
  const s2 = ok(await start("parity-create-2"));
  t.shortWallet = await b.confirmCheckout(
    s2.id,
    { addressId: ADDRESS, window: ASAP, paymentMethod: "SIM_WALLET" },
    "parity-confirm-2"
  );
  const s3 = ok(await start("parity-create-3"));
  const pay = { addressId: ADDRESS, window: ASAP, paymentMethod: "SIM_CARD_OK" } as const;
  t.done = await b.confirmCheckout(s3.id, pay, "parity-confirm-3");
  t.retried = await b.confirmCheckout(s3.id, pay, "parity-confirm-3");
  t.cartAfter = await b.cart();

  const orders = byProvider(await b.orders());
  t.orders = orders;
  const [harborOrder, gaslampOrder, djOrder] = ok(orders);
  t.djBookings = await b.orderBookings(djOrder!.id);
  t.unknownOrder = await b.order("f0000000-0000-4000-8000-000000000998");

  const asked = ok(await b.requestCancel(harborOrder!.id));
  t.asked = asked;
  t.otherStore = await b.decideCancellation(ACTOR.partnerGaslamp, harborOrder!.id, true);
  t.stale = await b.decideCancellation(ACTOR.partnerHarbor, harborOrder!.id, true, asked.version - 1);
  t.approved = await b.decideCancellation(ACTOR.partnerHarbor, harborOrder!.id, true, asked.version);
  t.wallet = await b.wallet();
  await b.requestCancel(gaslampOrder!.id);
  t.kept = await b.decideCancellation(ACTOR.partnerGaslamp, gaslampOrder!.id, false);
  t.harborOrders = byProvider(await b.providerOrders(ACTOR.partnerHarbor));
  t.customerProviderOrders = await b.providerOrders(ACTOR.customerA);

  // Stock that disappears between validation and payment goes back to the customer to decide.
  const bartenderLine = lineOf(ok(await b.cart()), ITEM.bartender);
  await b.addToCart(ITEM.tequila, 2);
  const tequilaLine = lineOf(ok(await b.cart()), ITEM.tequila);
  const s4 = ok(
    await b.createCheckout(
      { cartId: cart.id, selectedLineIds: [tequilaLine, bartenderLine], mode: "COMBINED" },
      "parity-create-4"
    )
  );
  const tequila = ok(await b.listings(ACTOR.partnerHarbor)).find((l) => l.id === ITEM.tequila)!;
  await b.updateListing(ACTOR.partnerHarbor, ITEM.tequila, { active: false }, tequila.version);
  t.changed = await b.confirmCheckout(s4.id, pay, "parity-confirm-4");
  t.removed = await b.resolveIssue(s4.id, tequilaLine, "REMOVE");
  t.bartenderDone = await b.confirmCheckout(s4.id, pay, "parity-confirm-5");
  t.cancelClosed = await b.cancelCheckout(s4.id);
  t.ordersAtEnd = byProvider(await b.orders());
  return t;
}

/** Ids every backend shares (seed data) stay as they are; others become their order of appearance. */
const SEED_IDS = new Set<string>([
  ...ACTORS.map((a) => a.id),
  ...PROVIDERS.map((p) => p.id),
  ...CATALOG.map((c) => c.id),
  ...SEED_ADDRESSES.map((a) => a.id),
  "f0000000-0000-4000-8000-000000000998",
  "f0000000-0000-4000-8000-000000000999",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function normalize(value: unknown): unknown {
  const ids = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, walk((v as Record<string, unknown>)[k])])
      );
    if (typeof v === "string" && UUID.test(v) && !SEED_IDS.has(v.toLowerCase())) {
      if (!ids.has(v)) ids.set(v, `id#${ids.size + 1}`);
      return ids.get(v);
    }
    if (typeof v === "string" && TIME.test(v)) return "<time>";
    return v;
  };
  return walk(value);
}

describe("parity: cart, checkout and orders behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const runs = await Promise.all(backends.map(script));
    const memory = runs[0]!;
    // A sanity check that the script went through both successes and refusals.
    expect(memory.declined).toMatchObject({
      ok: { state: "FAILED", failureCode: "PAYMENT_SIMULATED_DECLINE" },
    });
    expect(memory.shortWallet).toMatchObject({ ok: { state: "FAILED", failureCode: "WALLET_INSUFFICIENT" } });
    expect(memory.done).toMatchObject({ ok: { state: "PARTIALLY_COMPLETED" } });
    expect(memory.otherStore).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory.stale).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory.approved).toMatchObject({ ok: { state: "CANCELLED", providerId: HARBOR } });
    expect(memory.changed).toMatchObject({ ok: { state: "REQUIRES_ACTION" } });
    expect(memory.bartenderDone).toMatchObject({ ok: { state: "COMPLETED" } });
    const expected = normalize(memory);
    for (const [i, run] of runs.slice(1).entries()) {
      const actual = normalize(run) as Record<string, unknown>;
      for (const key of Object.keys(memory)) {
        expect(actual[key], `${backends[i + 1]!.name}: ${key}`).toEqual(
          (expected as Record<string, unknown>)[key]
        );
      }
    }
  });
});
