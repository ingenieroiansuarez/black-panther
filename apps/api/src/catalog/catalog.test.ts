import { ACTOR, CATALOG, ITEM, PROVIDERS } from "@bp/api-client";
import { CatalogItem, CatalogListing, ItemAvailability, Provider } from "@bp/contracts";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);
const HARBOR = PROVIDERS[0]!.id;

describe("catalog: public browsing", () => {
  it("lists providers and every active item in the contract shape, without signing in", async () => {
    const providers = await api.call("GET", "/providers");
    expect(Provider.array().parse(providers.body.data)).toEqual(PROVIDERS);
    const items = await api.call("GET", "/catalog/items");
    expect(CatalogItem.array().parse(items.body.data)).toEqual(CATALOG);
  });

  it("filters by kind, in either query form, and rejects an unknown kind", async () => {
    const one = await api.call("GET", "/catalog/items?kind=SERVICE");
    expect(one.body.data.map((c: CatalogItem) => c.id)).toEqual(
      CATALOG.filter((c) => c.kind === "SERVICE").map((c) => c.id)
    );
    const both = await api.call("GET", "/catalog/items?kind=SERVICE&kind=RENTAL");
    const comma = await api.call("GET", "/catalog/items?kind=SERVICE,RENTAL");
    expect(both.body.data).toEqual(comma.body.data);
    expect(both.body.data.length).toBe(
      CATALOG.filter((c) => c.kind === "SERVICE" || c.kind === "RENTAL").length
    );
    expect((await api.call("GET", "/catalog/items?kind=BOAT")).body.error?.code).toBe("VALIDATION_FAILED");
  });

  it("returns one item, and RESOURCE_NOT_FOUND or VALIDATION_FAILED for unknown or malformed ids", async () => {
    expect((await api.call("GET", `/catalog/items/${ITEM.tequila}`)).body.data.id).toBe(ITEM.tequila);
    expect((await api.call("GET", "/catalog/items/c0000000-0000-4000-8000-000000000999")).status).toBe(404);
    expect((await api.call("GET", "/catalog/items/1;DROP")).body.error?.code).toBe("VALIDATION_FAILED");
  });

  it("searches ignoring case and accents, like the customer app", async () => {
    const r = await api.call("GET", "/catalog/search?q=ROSE");
    expect(r.body.data.map((c: CatalogItem) => c.id)).toEqual([ITEM.sparkling]);
    expect((await api.call("GET", "/catalog/search?q=zzz")).body.data).toEqual([]);
    expect((await api.call("GET", "/catalog/search")).body.data).toHaveLength(CATALOG.length);
  });

  it("reports availability: stock for stocked items, null for slot-based ones", async () => {
    const r = await api.call("GET", `/availability?itemId=${ITEM.sparkling},${ITEM.bartender}`);
    expect(ItemAvailability.array().parse(r.body.data)).toEqual([
      { itemId: ITEM.sparkling, available: CATALOG.find((c) => c.id === ITEM.sparkling)!.available },
      { itemId: ITEM.bartender, available: null },
    ]);
    expect((await api.call("GET", "/availability")).body.error?.code).toBe("VALIDATION_FAILED");
    // Uppercase hex is the same uuid, answered in canonical form.
    expect((await api.call("GET", `/availability?itemId=${ITEM.bartender.toUpperCase()}`)).body.data).toEqual(
      [{ itemId: ITEM.bartender, available: null }]
    );
    expect((await api.call("GET", "/availability?itemId=c0000000-0000-4000-8000-000000000999")).status).toBe(
      404
    );
  });
});

describe("catalog: listings", () => {
  it("a partner sees only its own listings; the Org Admin sees all", async () => {
    const harbor = await api.call("GET", "/partner/catalog", {
      token: await api.signIn(ACTOR.partnerHarbor),
    });
    const listings = CatalogListing.array().parse(harbor.body.data);
    expect(listings.length).toBeGreaterThan(0);
    expect(listings.every((l) => l.providerId === HARBOR)).toBe(true);
    const all = await api.call("GET", "/partner/catalog", { token: await api.signIn(ACTOR.orgAdmin) });
    expect(all.body.data).toHaveLength(CATALOG.length);
  });

  it("a price change needs the version, commits with its audit row and event, and is refused when stale", async () => {
    const token = await api.signIn(ACTOR.partnerHarbor);
    const ok = await api.call("PATCH", `/partner/catalog/${ITEM.sparkling}`, {
      token,
      headers: { "if-match": '"1"' },
      body: { priceMinor: 3500 },
    });
    expect(CatalogListing.parse(ok.body.data)).toMatchObject({
      price: { minorUnits: 3500 },
      version: 2,
      active: true,
    });
    expect((await api.call("GET", `/catalog/items/${ITEM.sparkling}`)).body.data.price.minorUnits).toBe(3500);

    const audit = await db.query(
      "SELECT actor_id, command, outcome FROM audit_log ORDER BY sequence DESC LIMIT 1"
    );
    expect(audit.rows[0]).toEqual({
      actor_id: ACTOR.partnerHarbor,
      command: "catalog.updateListing",
      outcome: "OK",
    });
    const event = await db.query(
      "SELECT topic, aggregate_id, payload FROM outbox ORDER BY sequence DESC LIMIT 1"
    );
    expect(event.rows[0]).toEqual({
      topic: "catalog.listing_updated",
      aggregate_id: ITEM.sparkling,
      payload: { priceBefore: 3200, priceAfter: 3500, active: true, version: 2 },
    });

    const stale = await api.call("PATCH", `/partner/catalog/${ITEM.sparkling}`, {
      token,
      headers: { "if-match": "1" },
      body: { priceMinor: 3600 },
    });
    expect(stale).toMatchObject({ status: 409, body: { error: { code: "VERSION_CONFLICT" } } });
    const refused = await db.query(
      "SELECT outcome, error_code FROM audit_log ORDER BY sequence DESC LIMIT 1"
    );
    expect(refused.rows[0]).toEqual({ outcome: "REFUSED", error_code: "VERSION_CONFLICT" });
  });

  it("needs If-Match and a well-formed body", async () => {
    const token = await api.signIn(ACTOR.partnerHarbor);
    const path = `/partner/catalog/${ITEM.tequila}`;
    expect(
      (await api.call("PATCH", path, { token, body: { active: false } })).body.error?.details?.fields
    ).toEqual(["If-Match"]);
    for (const body of [{ priceMinor: "free" }, { active: false, owner: "me" }]) {
      expect(
        (await api.call("PATCH", path, { token, headers: { "if-match": "1" }, body })).body.error?.code
      ).toBe("VALIDATION_FAILED");
    }
  });

  it("the Org Admin hides a listing: customers stop seeing it and it counts as sold out", async () => {
    const token = await api.signIn(ACTOR.orgAdmin);
    const hidden = await api.call("PATCH", `/partner/catalog/${ITEM.cava}`, {
      token,
      headers: { "if-match": "1" },
      body: { active: false },
    });
    expect(hidden.body.data).toMatchObject({ active: false, version: 2 });
    const event = await db.query("SELECT payload FROM outbox WHERE aggregate_id = $1", [ITEM.cava]);
    expect(event.rows[0]!.payload).toMatchObject({ moderated: true });
    expect((await api.call("GET", "/catalog/items")).body.data.map((c: CatalogItem) => c.id)).not.toContain(
      ITEM.cava
    );
    expect((await api.call("GET", `/catalog/items/${ITEM.cava}`)).status).toBe(404);
    expect((await api.call("GET", `/availability?itemId=${ITEM.cava}`)).body.data).toEqual([
      { itemId: ITEM.cava, available: 0 },
    ]);
    // The provider still sees it, switched off.
    const own = await api.call("GET", "/partner/catalog", { token: await api.signIn(ACTOR.partnerHarbor) });
    expect(own.body.data.find((l: CatalogListing) => l.id === ITEM.cava)).toMatchObject({ active: false });
  });

  it("of two editors on the same version, exactly one wins", async () => {
    const token = await api.signIn(ACTOR.partnerHarbor);
    const edit = (priceMinor: number) =>
      api.call("PATCH", `/partner/catalog/${ITEM.champagne}`, {
        token,
        headers: { "if-match": "1" },
        body: { priceMinor },
      });
    const results = await Promise.all([edit(9000), edit(9100)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
