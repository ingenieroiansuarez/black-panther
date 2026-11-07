import { describe, expect, it } from "vitest";
import type { Actor } from "@bp/contracts";
import { matchesSearch, planListingUpdate } from "./catalog";

const ORG = "a1f2c3d4-0000-4000-8000-000000000001";
const OTHER = "a1f2c3d4-0000-4000-8000-000000000002";
const actor = (role: Actor["role"], organizationId: string | null = null): Actor => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "t",
  role,
  organizationId,
});
const listing = { providerId: ORG, priceMinor: 3200, active: true, version: 1 };

describe("catalog rules", () => {
  it("search ignores case and accents, and an empty query matches everything", () => {
    const item = { title: "Sparkling Rosé, 750 ml", description: "Dry and bright" };
    expect(matchesSearch(item, "rose")).toBe(true);
    expect(matchesSearch(item, "  ROSÉ ")).toBe(true);
    expect(matchesSearch(item, "bright")).toBe(true);
    expect(matchesSearch(item, "tequila")).toBe(false);
    expect(matchesSearch(item, "")).toBe(true);
  });

  it("a provider changes the price and visibility of its own listing", () => {
    expect(planListingUpdate(actor("PARTNER_STAFF", ORG), listing, { priceMinor: 3500 }, 1)).toEqual({
      priceMinor: 3500,
      active: true,
      version: 2,
      moderated: false,
    });
  });

  it("a provider cannot touch another organization's listing", () => {
    expect(() => planListingUpdate(actor("PARTNER_STAFF", OTHER), listing, { active: false }, 1)).toThrow(
      expect.objectContaining({ code: "FORBIDDEN_SCOPE" })
    );
  });

  it("the Org Admin may hide a listing but never price it", () => {
    expect(planListingUpdate(actor("ORG_ADMIN"), listing, { active: false }, 1)).toMatchObject({
      active: false,
      moderated: true,
    });
    expect(() => planListingUpdate(actor("ORG_ADMIN"), listing, { priceMinor: 1 }, 1)).toThrow(
      expect.objectContaining({ code: "FORBIDDEN_SCOPE" })
    );
  });

  it("roles without catalog rights are refused", () => {
    for (const role of ["CUSTOMER", "DRIVER", "DISPATCHER", "SUPPORT_AGENT"] as const) {
      expect(() => planListingUpdate(actor(role), listing, { active: false }, 1)).toThrow(
        expect.objectContaining({ code: "FORBIDDEN_SCOPE" })
      );
    }
  });

  it("refuses a stale version, an out-of-range price and a change that changes nothing", () => {
    const p = actor("PARTNER_STAFF", ORG);
    expect(() => planListingUpdate(p, listing, { priceMinor: 3500 }, 0)).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    for (const priceMinor of [0, 1_000_001, 12.5]) {
      expect(() => planListingUpdate(p, listing, { priceMinor }, 1)).toThrow(
        expect.objectContaining({ code: "VALIDATION_FAILED" })
      );
    }
    expect(() => planListingUpdate(p, listing, { priceMinor: 3200, active: true }, 1)).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" })
    );
  });
});
