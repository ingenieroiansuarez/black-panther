import type { Cart, CartLine } from "@bp/contracts";
import { describe, expect, it } from "vitest";
import { draftCartConflicts, orderGroups } from "./cart";
import { isEventClosed } from "./m5";

const usd = (minorUnits: number) => ({ currency: "USD", minorUnits });
const line = (id: string, providerId: string, itemId = `item-${id}`): CartLine => ({
  id,
  itemId,
  kind: "PRODUCT",
  providerId,
  quantity: 1,
  priceSnapshot: usd(100),
  selected: true,
});

describe("an event's purchases stay its own", () => {
  it("checkout makes one order per provider and per event", () => {
    const lines = [line("a", "p1"), line("b", "p1"), line("c", "p1"), line("d", "p2")];
    const draftOf = (id: string) => ({ b: "event-1", c: "event-2", d: "event-1" })[id];
    expect(orderGroups(lines, draftOf).map((g) => [g.providerId, g.lineIds, g.subtotal.minorUnits])).toEqual([
      ["p1", ["a"], 100],
      ["p1", ["b"], 100],
      ["p1", ["c"], 100],
      ["p2", ["d"], 100],
    ]);
    // Without events it is one order per provider, as before.
    expect(orderGroups(lines).map((g) => g.lineIds)).toEqual([["a", "b", "c"], ["d"]]);
  });

  it("a draft's items may not merge into a line that is a plain purchase or another event's", () => {
    const cart: Cart = { id: "cart", version: 1, lines: [line("a", "p1", "ice"), line("b", "p1", "tonic")] };
    const draftOf = (id: string) => ({ b: "event-1" })[id];
    expect(draftCartConflicts(cart, ["ice", "tonic", "lime"], draftOf, "event-1")).toEqual(["ice"]);
    expect(draftCartConflicts(cart, ["ice", "tonic"], draftOf, "event-2")).toEqual(["ice", "tonic"]);
  });

  it("completed and cancelled events take no more purchases", () => {
    expect(["CONFIRMED", "PREPARING", "LIVE", "ON_HOLD"].some((s) => isEventClosed(s as never))).toBe(false);
    expect(isEventClosed("COMPLETED") && isEventClosed("CANCELLED")).toBe(true);
  });
});
