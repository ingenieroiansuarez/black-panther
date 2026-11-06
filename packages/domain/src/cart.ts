import type { Cart, CartLine, CatalogItem } from "@bp/contracts";
import { DomainError } from "./errors";
import { multiply, sum } from "./money";

export const MAX_QTY = 99;

/** Adds an item or merges it into the existing line for that item. */
export function addLine(cart: Cart, item: CatalogItem, quantity: number, newId: () => string): Cart {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new DomainError("VALIDATION_FAILED", "Quantity must be ≥ 1");
  if (item.available === 0)
    throw new DomainError("AVAILABILITY_CHANGED", "Item is out of stock", { itemId: item.id });
  const existing = cart.lines.find((l) => l.itemId === item.id);
  const lines: CartLine[] = existing
    ? cart.lines.map((l) =>
        l === existing ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + quantity) } : l
      )
    : [
        ...cart.lines,
        {
          id: newId(),
          itemId: item.id,
          kind: item.kind,
          providerId: item.providerId,
          quantity: Math.min(MAX_QTY, quantity),
          priceSnapshot: item.price,
          selected: true,
        },
      ];
  return { ...cart, version: cart.version + 1, lines };
}

export function updateLine(
  cart: Cart,
  lineId: string,
  patch: { quantity?: number; selected?: boolean }
): Cart {
  const line = cart.lines.find((l) => l.id === lineId);
  if (!line) throw new DomainError("RESOURCE_NOT_FOUND", "Cart line not found", { lineId });
  if (
    patch.quantity !== undefined &&
    (!Number.isInteger(patch.quantity) || patch.quantity < 1 || patch.quantity > MAX_QTY)
  ) {
    throw new DomainError("VALIDATION_FAILED", `Quantity must be between 1 and ${MAX_QTY}`);
  }
  if (patch.selected !== undefined && typeof patch.selected !== "boolean") {
    throw new DomainError("VALIDATION_FAILED", "Selected must be true or false");
  }
  // Only these two fields are the customer's to change. Price, provider and item stay authoritative
  // (docs/04 invariants 1 and 7), whatever else arrives over the wire.
  const change = {
    ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
    ...(patch.selected !== undefined ? { selected: patch.selected } : {}),
  };
  return {
    ...cart,
    version: cart.version + 1,
    lines: cart.lines.map((l) => (l.id === lineId ? { ...l, ...change } : l)),
  };
}

export function removeLine(cart: Cart, lineId: string): Cart {
  if (!cart.lines.some((l) => l.id === lineId))
    throw new DomainError("RESOURCE_NOT_FOUND", "Cart line not found", { lineId });
  return { ...cart, version: cart.version + 1, lines: cart.lines.filter((l) => l.id !== lineId) };
}

/** Removes committed lines after a successful checkout; all other lines are retained (REQ-CHK-01). */
export function removeCommitted(cart: Cart, committedLineIds: readonly string[]): Cart {
  const set = new Set(committedLineIds);
  return { ...cart, version: cart.version + 1, lines: cart.lines.filter((l) => !set.has(l.id)) };
}

export const lineTotal = (l: CartLine) => multiply(l.priceSnapshot, l.quantity);
export const cartTotal = (lines: readonly CartLine[]) => sum(lines.map(lineTotal));
export const itemCount = (cart: Cart) => cart.lines.reduce((n, l) => n + l.quantity, 0);

export function groupByProvider(lines: readonly CartLine[]): Map<string, CartLine[]> {
  const groups = new Map<string, CartLine[]>();
  for (const l of lines) groups.set(l.providerId, [...(groups.get(l.providerId) ?? []), l]);
  return groups;
}
