import type { Actor, CatalogItem } from "@bp/contracts";
import { foldForSearch } from "@bp/i18n";
import { DomainError } from "./errors";
import { assertVersion, authorize, can } from "./ops";

/** Catalog search (SCR-CW-002): every word-part of the query must appear, ignoring case and accents. */
export function matchesSearch(item: Pick<CatalogItem, "title" | "description">, query: string): boolean {
  const needle = foldForSearch(query.trim());
  return !needle || foldForSearch(`${item.title} ${item.description}`).includes(needle);
}

export const PRICE_MINOR_MIN = 1;
export const PRICE_MINOR_MAX = 1_000_000;

/**
 * Price and visibility change on one listing (SCR-PA-004, SCR-PR-004, SCR-AD-018), shared by the
 * prototype engine and the production API:
 * - a provider edits its own listings (catalog.edit, own organization);
 * - the platform may only hide or show a listing (catalog.moderate), never set its price;
 * - the change is made against the version the editor saw, and must change something.
 */
export function planListingUpdate(
  actor: Actor,
  listing: { providerId: string; priceMinor: number; active: boolean; version: number },
  patch: { priceMinor?: number; active?: boolean },
  expectedVersion: number | undefined
): { priceMinor: number; active: boolean; version: number; moderated: boolean } {
  const moderated = !can(actor, "catalog.edit") && can(actor, "catalog.moderate");
  if (moderated) {
    if (patch.priceMinor !== undefined) {
      throw new DomainError("FORBIDDEN_SCOPE", "Only the provider sets its prices", {
        action: "catalog.edit",
      });
    }
  } else authorize(actor, "catalog.edit", listing.providerId);
  assertVersion(listing.version, expectedVersion);
  const priceMinor = patch.priceMinor ?? listing.priceMinor;
  if (!Number.isInteger(priceMinor) || priceMinor < PRICE_MINOR_MIN || priceMinor > PRICE_MINOR_MAX) {
    throw new DomainError("VALIDATION_FAILED", "Price must be between 0.01 and 10,000.00", {
      field: "priceMinor",
    });
  }
  const active = patch.active ?? listing.active;
  if (priceMinor === listing.priceMinor && active === listing.active) {
    throw new DomainError("VALIDATION_FAILED", "Nothing changed");
  }
  return { priceMinor, active, version: listing.version + 1, moderated };
}
