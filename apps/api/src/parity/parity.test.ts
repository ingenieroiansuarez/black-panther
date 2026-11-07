import { ACTOR, ITEM } from "@bp/api-client";
import { apiBackend, memoryBackend, simulatorBackend, type Backend } from "./backends";

/**
 * One script, three backends: the identity and catalog behavior the apps rely on must be the same
 * whether they run on the in-process engine, the simulator or the production API.
 */
async function script(b: Backend) {
  const t: Record<string, unknown> = {};
  t.providers = await b.providers();
  t.catalog = await b.catalog();
  t.services = await b.catalog(["SERVICE"]);
  t.item = await b.item(ITEM.tequila);
  t.unknownItem = await b.item("c0000000-0000-4000-8000-000000000999");
  t.harborListings = await b.listings(ACTOR.partnerHarbor);
  t.bartenderListings = await b.listings(ACTOR.bartender1);
  t.customerListings = await b.listings(ACTOR.customerA);
  t.reprice = await b.updateListing(ACTOR.partnerHarbor, ITEM.sparkling, { priceMinor: 3500 }, 1);
  t.otherOrgEdit = await b.updateListing(ACTOR.partnerGaslamp, ITEM.sparkling, { active: false }, 2);
  t.staleEdit = await b.updateListing(ACTOR.partnerHarbor, ITEM.sparkling, { priceMinor: 3600 }, 1);
  t.noChange = await b.updateListing(ACTOR.partnerHarbor, ITEM.sparkling, { priceMinor: 3500 }, 2);
  t.badPrice = await b.updateListing(ACTOR.partnerHarbor, ITEM.sparkling, { priceMinor: 0 }, 2);
  t.adminPrice = await b.updateListing(ACTOR.orgAdmin, ITEM.cava, { priceMinor: 100 }, 1);
  t.adminHide = await b.updateListing(ACTOR.orgAdmin, ITEM.cava, { active: false }, 1);
  t.catalogAfter = await b.catalog();
  t.hiddenItem = await b.item(ITEM.cava);
  t.directory = await b.directory(ACTOR.support);
  t.customerDirectory = await b.directory(ACTOR.customerA);
  t.driverDirectory = await b.directory(ACTOR.driverA);
  return t;
}

describe("parity: identity and catalog behave the same on the engine, the simulator and the API", () => {
  it("the same script gives the same answers on all three backends", async () => {
    const backends = [memoryBackend(), await simulatorBackend(), await apiBackend()];
    const [memory, ...others] = await Promise.all(backends.map(script));
    // A sanity check that the script exercised both successes and refusals.
    expect(memory!.reprice).toMatchObject({ ok: { version: 2, price: { minorUnits: 3500 } } });
    expect(memory!.otherOrgEdit).toEqual({ error: "FORBIDDEN_SCOPE" });
    expect(memory!.staleEdit).toEqual({ error: "VERSION_CONFLICT" });
    expect(memory!.hiddenItem).toEqual({ error: "RESOURCE_NOT_FOUND" });
    for (const [i, t] of others.entries()) {
      for (const key of Object.keys(memory!)) {
        expect(t[key], `${backends[i + 1]!.name}: ${key}`).toEqual(memory![key]);
      }
    }
  });
});
