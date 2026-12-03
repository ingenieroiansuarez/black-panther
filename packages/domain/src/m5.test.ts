import type { CatalogItem, EventDetails } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import {
  trackingProgress,
  SHORTAGE_ORDER_STATES,
  EVENT_TRANSITIONS,
  REVISION_TRANSITIONS,
  SUBSTITUTION_TRANSITIONS,
  TICKET_TRANSITIONS,
  acceptsRevisions,
  assertCreditWithinOrder,
  assertRevisionTransition,
  assertTicketTransition,
  revisionImpact,
  suggestSubstitute,
  triageSupportMessage,
} from "./m5";
import { isDomainError } from "./errors";

const usd = (minorUnits: number) => ({ currency: "USD", minorUnits });
const P1 = "a1f2c3d4-0000-4000-8000-000000000001";
const P2 = "a1f2c3d4-0000-4000-8000-000000000002";
const mk = (id: string, price: number, available: number | null, providerId = P1): CatalogItem => ({
  id,
  kind: "PRODUCT",
  title: id,
  description: "",
  providerId,
  price: usd(price),
  priceUnit: "UNIT",
  available,
});
const id = (n: number) => `c0000000-0000-4000-8000-00000000000${n}`;

const errCode = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return isDomainError(e) ? e.code : "OTHER";
  }
  return "OK";
};

describe("substitute suggester", () => {
  const original = mk(id(1), 3000, 0);
  const similar = { [id(1)]: [id(2), id(3), id(4)] };

  it("picks the first curated item with enough stock from the same provider", () => {
    const catalog = [
      original,
      mk(id(2), 2000, 1),
      mk(id(3), 3100, 9),
      mk(id(4), 2900, 9, P2),
      mk(id(5), 3000, 9),
    ];
    const s = suggestSubstitute(original, 2, catalog, similar);
    expect(s.item?.id).toBe(id(3)); // id(2) lacks stock, id(4) is another provider, id(5) is not curated
    expect(s.rationale).toEqual([
      "sub.why.similar",
      "sub.why.sameProvider",
      "sub.why.inStock",
      "sub.why.pricier",
    ]);
  });

  it("never offers an unrelated product, and explains why there is no alternative", () => {
    expect(suggestSubstitute(original, 1, [original, mk(id(5), 3000, 9)], {}).rationale).toEqual([
      "sub.why.noneSimilar",
    ]);
    expect(suggestSubstitute(original, 1, [original, mk(id(2), 2000, 0)], similar)).toEqual({
      item: null,
      rationale: ["sub.why.noneInStock"],
    });
  });
});

describe("tracking and shortages (M6.4b)", () => {
  it("progress follows the delivery; an order with none is either done or not started", () => {
    expect(trackingProgress(null, "CREATED")).toBe(0);
    expect(trackingProgress(null, "FULFILLED")).toBe(1);
    expect(trackingProgress("ASSIGNED", "READY")).toBe(0.15);
    expect(trackingProgress("DELIVERED", "FULFILLED")).toBe(1);
    expect(trackingProgress("RETURNED", "FULFILLMENT_FAILED")).toBe(0);
  });
  it("a store reports a shortage only before the order is handed over", () => {
    expect(SHORTAGE_ORDER_STATES).toEqual(["CREATED", "ACCEPTED", "PREPARING"]);
  });
});

describe("M5 state machines (docs/05)", () => {
  it("terminal states have no exits and every target is a known state", () => {
    for (const table of [
      SUBSTITUTION_TRANSITIONS,
      EVENT_TRANSITIONS,
      REVISION_TRANSITIONS,
      TICKET_TRANSITIONS,
    ]) {
      const states = Object.keys(table);
      for (const targets of Object.values(table)) for (const t of targets) expect(states).toContain(t);
    }
    expect(SUBSTITUTION_TRANSITIONS.APPROVED).toEqual([]);
    expect(REVISION_TRANSITIONS.APPLIED).toEqual([]);
    expect(TICKET_TRANSITIONS.CLOSED).toEqual([]);
  });

  it("revisions apply only after approval; tickets reopen only from resolved", () => {
    expect(errCode(() => assertRevisionTransition("REVIEWING", "APPLIED"))).toBe("INVALID_TRANSITION");
    expect(errCode(() => assertRevisionTransition("APPROVED", "APPLIED"))).toBe("OK");
    expect(errCode(() => assertTicketTransition("CLOSED", "REOPENED"))).toBe("INVALID_TRANSITION");
    expect(errCode(() => assertTicketTransition("RESOLVED", "REOPENED"))).toBe("OK");
    expect(acceptsRevisions("LIVE")).toBe(true);
    expect(acceptsRevisions("COMPLETED")).toBe(false);
  });
});

describe("revision impact", () => {
  const catalog = (x: string) => [mk(id(1), 1000, 9), mk(id(2), 500, 9, P2)].find((c) => c.id === x);
  const base: EventDetails = {
    title: "Party",
    dateTime: "2027-01-15T04:00:00.000Z",
    durationHours: 4,
    guestCount: 30,
    venue: "Rooftop",
    items: [
      { kind: "PRODUCT", referenceId: id(1), quantity: 2 },
      { kind: "PRODUCT", referenceId: id(2), quantity: 1 },
    ],
  };

  it("reports quote before and after, deltas and only the providers whose lines change", () => {
    const next = {
      ...base,
      guestCount: 40,
      items: [
        { kind: "PRODUCT" as const, referenceId: id(1), quantity: 3 },
        { kind: "PRODUCT" as const, referenceId: id(2), quantity: 1 },
      ],
    };
    expect(revisionImpact(base, next, catalog)).toEqual({
      quoteBefore: usd(2500),
      quoteAfter: usd(3500),
      guestDelta: 10,
      durationDelta: 0,
      timeChanged: false,
      venueChanged: false,
      itemsChanged: true,
      affectedProviderIds: [P1],
    });
  });

  it("refuses unknown catalog items", () => {
    const bad = { ...base, items: [{ kind: "PRODUCT" as const, referenceId: id(9), quantity: 1 }] };
    expect(errCode(() => revisionImpact(base, bad, catalog))).toBe("VALIDATION_FAILED");
  });
});

describe("support triage and credit limit", () => {
  it("classifies deterministically and keeps money decisions with people", () => {
    expect(triageSupportMessage("Where is my order?")).toEqual({
      category: "ORDER_STATUS",
      suggestion: "SHARE_STATUS",
      requiresHuman: false,
    });
    expect(triageSupportMessage("A bottle arrived broken").category).toBe("DAMAGED");
    expect(triageSupportMessage("Falta una botella").category).toBe("MISSING_ITEM");
    expect(triageSupportMessage("Can you help me?")).toMatchObject({
      category: "OTHER",
      requiresHuman: true,
    });
  });

  it("caps credits at the order total", () => {
    expect(errCode(() => assertCreditWithinOrder(3200, 3200))).toBe("OK");
    expect(errCode(() => assertCreditWithinOrder(3201, 3200))).toBe("FORBIDDEN_SCOPE");
    expect(errCode(() => assertCreditWithinOrder(0, 3200))).toBe("VALIDATION_FAILED");
    expect(errCode(() => assertCreditWithinOrder(1.5, 3200))).toBe("VALIDATION_FAILED");
  });
});
