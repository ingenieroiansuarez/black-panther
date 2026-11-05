import { describe, expect, it } from "vitest";
import { cartReducer, emptyCart, groupByProvider, isCartState, itemCount, subtotalMinor } from "./cart";
import { catalog, findItem } from "./fixtures";

const rose = findItem("c0000000-0000-4000-8000-000000000101")!;
const bartender = findItem("c0000000-0000-4000-8000-000000000201")!;
const soldOut = catalog.find((i) => !i.inStock)!;

describe("cartReducer", () => {
  it("adds mixed line kinds and merges repeated items", () => {
    let s = cartReducer(emptyCart, { type: "add", item: rose });
    s = cartReducer(s, { type: "add", item: rose });
    s = cartReducer(s, { type: "add", item: bartender, quantity: 4 });
    expect(s.lines).toHaveLength(2);
    expect(itemCount(s)).toBe(6);
    expect(s.lines.map((l) => l.kind)).toEqual(["PRODUCT", "SERVICE"]);
    expect(s.version).toBe(3);
  });

  it("never adds out-of-stock items", () => {
    expect(cartReducer(emptyCart, { type: "add", item: soldOut })).toBe(emptyCart);
  });

  it("rejects invalid quantities", () => {
    const s = cartReducer(emptyCart, { type: "add", item: rose });
    const id = s.lines[0]!.id;
    expect(cartReducer(s, { type: "setQuantity", lineId: id, quantity: 0 })).toBe(s);
    expect(cartReducer(s, { type: "setQuantity", lineId: id, quantity: 1.5 })).toBe(s);
    expect(cartReducer(s, { type: "setQuantity", lineId: id, quantity: 3 }).lines[0]!.quantity).toBe(3);
  });

  it("computes subtotals in integer minor units, optionally only selected lines", () => {
    let s = cartReducer(emptyCart, { type: "add", item: rose, quantity: 2 });
    s = cartReducer(s, { type: "add", item: bartender, quantity: 4 });
    expect(subtotalMinor(s)).toBe(2 * 3200 + 4 * 7500);
    s = cartReducer(s, { type: "select", lineId: s.lines[1]!.id, selected: false });
    expect(subtotalMinor(s, true)).toBe(6400);
  });

  it("groups by provider and removes lines", () => {
    let s = cartReducer(emptyCart, { type: "add", item: rose });
    s = cartReducer(s, { type: "add", item: bartender });
    expect(groupByProvider(s).size).toBe(2);
    s = cartReducer(s, { type: "remove", lineId: s.lines[0]!.id });
    expect(s.lines).toHaveLength(1);
  });

  it("validates persisted state", () => {
    expect(isCartState({ version: 1, lines: [] })).toBe(true);
    expect(isCartState({ version: "x", lines: [] })).toBe(false);
    expect(isCartState(null)).toBe(false);
  });
});
