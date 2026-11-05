import type { CatalogItem, ItemKind } from "./fixtures";

/**
 * Pure cart reducer for the M1 demo. Lines follow the CartLine contract
 * (one kind, one provider, quantity >= 1, price snapshot in minor units).
 * In M4 this state moves server-side into simulator-api.
 */
export interface CartLine {
  id: string;
  itemId: string;
  kind: ItemKind;
  providerId: string;
  quantity: number;
  priceSnapshotMinor: number;
  selected: boolean;
}

export interface CartState {
  version: number;
  lines: CartLine[];
}

export type CartAction =
  | { type: "add"; item: CatalogItem; quantity?: number }
  | { type: "setQuantity"; lineId: string; quantity: number }
  | { type: "remove"; lineId: string }
  | { type: "select"; lineId: string; selected: boolean }
  | { type: "replace"; state: CartState };

export const emptyCart: CartState = { version: 0, lines: [] };
export const MAX_QTY = 99;

const lineIdFor = (itemId: string) => `line-${itemId}`;

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "add": {
      const { item } = action;
      const qty = Math.max(1, action.quantity ?? 1);
      if (!item.inStock) return state;
      const existing = state.lines.find((l) => l.itemId === item.id);
      const lines = existing
        ? state.lines.map((l) =>
            l === existing ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + qty) } : l
          )
        : [
            ...state.lines,
            {
              id: lineIdFor(item.id),
              itemId: item.id,
              kind: item.kind,
              providerId: item.providerId,
              quantity: Math.min(MAX_QTY, qty),
              priceSnapshotMinor: item.priceMinor,
              selected: true,
            },
          ];
      return { version: state.version + 1, lines };
    }
    case "setQuantity": {
      if (!Number.isInteger(action.quantity) || action.quantity < 1 || action.quantity > MAX_QTY)
        return state;
      return {
        version: state.version + 1,
        lines: state.lines.map((l) => (l.id === action.lineId ? { ...l, quantity: action.quantity } : l)),
      };
    }
    case "remove":
      return { version: state.version + 1, lines: state.lines.filter((l) => l.id !== action.lineId) };
    case "select":
      return {
        version: state.version + 1,
        lines: state.lines.map((l) => (l.id === action.lineId ? { ...l, selected: action.selected } : l)),
      };
    case "replace":
      return action.state;
  }
}

export const itemCount = (s: CartState) => s.lines.reduce((n, l) => n + l.quantity, 0);
export const lineTotalMinor = (l: CartLine) => l.quantity * l.priceSnapshotMinor;
export const subtotalMinor = (s: CartState, onlySelected = false) =>
  s.lines.filter((l) => !onlySelected || l.selected).reduce((sum, l) => sum + lineTotalMinor(l), 0);

/** Groups lines by provider (FulfillmentGroup preview for SCR-CW-016). */
export function groupByProvider(s: CartState): Map<string, CartLine[]> {
  const groups = new Map<string, CartLine[]>();
  for (const l of s.lines) groups.set(l.providerId, [...(groups.get(l.providerId) ?? []), l]);
  return groups;
}

export function isCartState(value: unknown): value is CartState {
  if (!value || typeof value !== "object") return false;
  const v = value as CartState;
  return (
    Number.isInteger(v.version) &&
    Array.isArray(v.lines) &&
    v.lines.every((l) => typeof l.id === "string" && Number.isInteger(l.quantity) && l.quantity >= 1)
  );
}
