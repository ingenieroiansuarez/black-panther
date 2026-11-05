import type { Money } from "@bp/contracts";
import { DomainError } from "./errors";

export const money = (minorUnits: number, currency = "USD"): Money => {
  if (!Number.isSafeInteger(minorUnits))
    throw new DomainError("VALIDATION_FAILED", "Money must be integer minor units");
  return { currency, minorUnits };
};

export function multiply(m: Money, qty: number): Money {
  if (!Number.isInteger(qty)) throw new DomainError("VALIDATION_FAILED", "Quantity must be an integer");
  return money(m.minorUnits * qty, m.currency);
}

export function sum(items: Money[], currency = "USD"): Money {
  let total = 0;
  for (const m of items) {
    if (m.currency !== currency) throw new DomainError("VALIDATION_FAILED", "Mixed currencies");
    total += m.minorUnits;
  }
  return money(total, currency);
}
