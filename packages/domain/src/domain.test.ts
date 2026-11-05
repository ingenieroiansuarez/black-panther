import type { Cart, CatalogItem, Order } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import {
  addLine,
  assertCheckoutTransition,
  canRequestCancel,
  cartTotal,
  DomainError,
  estimateEventNeeds,
  missingFields,
  nextSimulatedState,
  parseEventPrompt,
  quoteEvent,
  removeCommitted,
  startCheckout,
  sum,
  transitionOrder,
  updateLine,
  zonedTimeToUtc,
} from "./index";

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const P1 = "a1f2c3d4-0000-4000-8000-000000000001";
const P2 = "a1f2c3d4-0000-4000-8000-000000000002";
const item = (over: Partial<CatalogItem>): CatalogItem => ({
  id: id(),
  kind: "PRODUCT",
  title: "Item",
  description: "",
  providerId: P1,
  price: { currency: "USD", minorUnits: 1000 },
  priceUnit: "UNIT",
  available: 10,
  ...over,
});
const emptyCart = (): Cart => ({ id: id(), version: 0, lines: [] });

describe("money", () => {
  it("rejects mixed currencies and floats", () => {
    expect(() =>
      sum([
        { currency: "USD", minorUnits: 1 },
        { currency: "EUR", minorUnits: 1 },
      ])
    ).toThrow(DomainError);
    expect(() => sum([{ currency: "USD", minorUnits: 1.5 }])).toThrow();
  });
});

describe("cart", () => {
  it("merges same item, caps quantity, refuses out-of-stock", () => {
    const a = item({});
    let c = addLine(emptyCart(), a, 2, id);
    c = addLine(c, a, 98, id);
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]!.quantity).toBe(99);
    expect(() => addLine(c, item({ available: 0 }), 1, id)).toThrow(/out of stock/);
  });

  it("validates quantity updates", () => {
    const c = addLine(emptyCart(), item({}), 1, id);
    expect(() => updateLine(c, c.lines[0]!.id, { quantity: 0 })).toThrow(DomainError);
    expect(() => updateLine(c, "missing", { quantity: 1 })).toThrow(/not found/);
  });
});

describe("partial checkout (REQ-CHK-01, E2E-003)", () => {
  const a = item({ providerId: P1 });
  const b = item({
    providerId: P2,
    kind: "SERVICE",
    available: null,
    price: { currency: "USD", minorUnits: 7500 },
  });
  const c0 = addLine(addLine(emptyCart(), a, 2, id), b, 4, id);
  const avail = (itemId: string) => (itemId === a.id ? 10 : null);

  it("commits only selected lines and retains the rest", () => {
    const s = startCheckout(c0, [c0.lines[0]!.id], "PARTIAL", avail, id);
    expect(s.state).toBe("AWAITING_PAYMENT");
    expect(s.selectedLineIds).toEqual([c0.lines[0]!.id]);
    expect(s.retainedLineIds).toEqual([c0.lines[1]!.id]);
    expect(s.total.minorUnits).toBe(2000);
    const after = removeCommitted(c0, s.selectedLineIds);
    expect(after.lines.map((l) => l.id)).toEqual([c0.lines[1]!.id]);
  });

  it("groups combined checkout by provider", () => {
    const s = startCheckout(
      c0,
      c0.lines.map((l) => l.id),
      "COMBINED",
      avail,
      id
    );
    expect(s.groups).toHaveLength(2);
    expect(s.total).toEqual(cartTotal(c0.lines));
  });

  it("COMBINED must include all lines", () => {
    expect(() => startCheckout(c0, [c0.lines[0]!.id], "COMBINED", avail, id)).toThrow(/PARTIAL/);
  });

  it("reports availability issues instead of silently changing the cart (REQ-SUB-01)", () => {
    const s = startCheckout(c0, [c0.lines[0]!.id], "PARTIAL", () => 1, id);
    expect(s.state).toBe("REQUIRES_ACTION");
    expect(s.issues).toEqual([{ lineId: c0.lines[0]!.id, code: "AVAILABILITY_CHANGED", available: 1 }]);
    expect(c0.lines[0]!.quantity).toBe(2);
  });

  it("rejects illegal checkout transitions with allowed actions", () => {
    expect(() => assertCheckoutTransition("COMPLETED", "PROCESSING")).toThrow(DomainError);
    try {
      assertCheckoutTransition("AWAITING_PAYMENT", "COMPLETED");
    } catch (e) {
      expect((e as DomainError).code).toBe("INVALID_TRANSITION");
      expect((e as DomainError).details?.allowedActions).toEqual(["PROCESSING", "CANCELLED", "FAILED"]);
    }
  });
});

describe("order state machine", () => {
  const order: Order = {
    id: id(),
    checkoutId: id(),
    providerId: P1,
    state: "CREATED",
    version: 1,
    lines: [
      {
        itemId: id(),
        kind: "PRODUCT",
        title: "x",
        quantity: 1,
        unitPrice: { currency: "USD", minorUnits: 1 },
      },
    ],
    total: { currency: "USD", minorUnits: 1 },
    addressId: id(),
    window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
    createdAt: "2026-11-05T00:00:00Z",
    history: [{ state: "CREATED", at: "2026-11-05T00:00:00Z", actor: "SYSTEM" }],
  };

  it("advances along the happy path and keeps history", () => {
    let o = order;
    for (let s = nextSimulatedState(o.state); s; s = nextSimulatedState(o.state))
      o = transitionOrder(o, s, "PROVIDER", "2026-11-05T00:01:00Z");
    expect(o.state).toBe("FULFILLED");
    expect(o.history.map((h) => h.state)).toEqual([
      "CREATED",
      "ACCEPTED",
      "PREPARING",
      "READY",
      "FULFILLING",
      "FULFILLED",
    ]);
    expect(o.version).toBe(6);
  });

  it("never jumps to delivered and gates cancellation", () => {
    expect(() => transitionOrder(order, "FULFILLED", "SYSTEM", "x")).toThrow(/cannot go/);
    expect(canRequestCancel("PREPARING")).toBe(true);
    expect(canRequestCancel("FULFILLING")).toBe(false);
  });
});

describe("events", () => {
  const refs = { bartender: "b", dj: "d", sparkling: "s", ice: "i", tonic: "t", barCart: "c" };

  it("lists missing mandatory fields", () => {
    expect(missingFields({ title: "", guestCount: undefined, dateTime: undefined, venue: "" })).toEqual([
      "title",
      "dateTime",
      "guestCount",
      "venue",
    ]);
    expect(
      missingFields({ title: "Party", guestCount: 30, dateTime: "2026-11-08T03:00:00Z", venue: "Roof" })
    ).toEqual([]);
  });

  it("estimates needs deterministically", () => {
    const e = estimateEventNeeds(30, 4, refs, { dj: true });
    expect(e.items).toEqual([
      { kind: "SERVICE", referenceId: "b", quantity: 4, note: "1×4h" },
      { kind: "PRODUCT", referenceId: "s", quantity: 6 },
      { kind: "PRODUCT", referenceId: "i", quantity: 3 },
      { kind: "PRODUCT", referenceId: "t", quantity: 2 },
      { kind: "SERVICE", referenceId: "d", quantity: 4, note: "4h" },
    ]);
    expect(estimateEventNeeds(81, 2, refs).items[0]!.quantity).toBe(6);
  });

  it("quotes from catalog prices and flags unknown references", () => {
    const cat = item({ id: "b" as never, price: { currency: "USD", minorUnits: 7500 } });
    const q = quoteEvent(
      [
        { kind: "SERVICE", referenceId: "b", quantity: 4 },
        { kind: "PRODUCT", referenceId: "zzz", quantity: 1 },
      ],
      (x) => (x === "b" ? cat : undefined)
    );
    expect(q.total.minorUnits).toBe(30000);
    expect(q.unknown).toEqual(["zzz"]);
  });

  it("converts San Diego wall-clock time across DST", () => {
    expect(zonedTimeToUtc(2026, 6, 4, 20, "America/Los_Angeles").toISOString()).toBe(
      "2026-07-05T03:00:00.000Z"
    );
    expect(zonedTimeToUtc(2026, 11, 31, 20, "America/Los_Angeles").toISOString()).toBe(
      "2027-01-01T04:00:00.000Z"
    );
  });

  it("parses prompts in English and Spanish", () => {
    const now = new Date("2026-11-05T12:00:00Z"); // Thursday
    const en = parseEventPrompt("Rooftop birthday for 30 guests on Saturday", now);
    expect(en).toMatchObject({ guestCount: 30, venue: "Rooftop", theme: "Birthday", wantsDj: true });
    // Saturday 2026-11-07 20:00 PST (UTC-8, after DST ended on Nov 1)
    expect(en.dateTime).toBe("2026-11-08T04:00:00.000Z");
    const es = parseEventPrompt("Boda en la playa para 120 invitados el viernes", now);
    expect(es).toMatchObject({ guestCount: 120, venue: "Beach", theme: "Wedding" });
    expect(parseEventPrompt("something fun", now)).toMatchObject({
      guestCount: undefined,
      dateTime: undefined,
    });
  });
});
