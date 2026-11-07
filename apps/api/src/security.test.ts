import { ACTOR, ACTORS, ITEM } from "@bp/api-client";
import { createApp } from "./app";
import { client, demoDatabase, startApi } from "./testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);

/** Expected answers per demo actor: [list listings, read directory, change a Harbor Cellars listing]. */
const MATRIX: Record<string, [boolean, boolean, boolean]> = {
  [ACTOR.customerA]: [false, false, false],
  [ACTOR.partnerHarbor]: [true, false, true],
  [ACTOR.partnerGaslamp]: [true, false, false],
  [ACTOR.bartender1]: [true, false, false],
  [ACTOR.driverA]: [false, false, false],
  [ACTOR.driverB]: [false, false, false],
  [ACTOR.dispatcher]: [false, false, false],
  [ACTOR.support]: [false, true, false],
  [ACTOR.orgAdmin]: [true, true, true],
  [ACTOR.partnerEventCo]: [true, false, false],
  [ACTOR.djCoastal]: [true, false, false],
};

const version = async (id: string) =>
  (await db.query<{ version: number }>("SELECT version FROM catalog_items WHERE id = $1", [id])).rows[0]!
    .version;

describe("threat model on the API: role escalation and tenant isolation", () => {
  it("covers every demo actor", () => {
    expect(Object.keys(MATRIX).sort()).toEqual(ACTORS.map((a) => a.id).sort());
  });

  for (const a of ACTORS) {
    it(`${a.name}: allowed exactly what the role matrix says, refused with FORBIDDEN_SCOPE otherwise`, async () => {
      const [listings, directory, edit] = MATRIX[a.id]!;
      const token = await api.signIn(a.id);
      const status = (allowed: boolean) => (allowed ? 200 : 403);

      expect((await api.call("GET", "/partner/catalog", { token })).status, "listings").toBe(
        status(listings)
      );
      expect((await api.call("GET", "/admin/directory", { token })).status, "directory").toBe(
        status(directory)
      );

      const before = await version(ITEM.tequila);
      const r = await api.call("PATCH", `/partner/catalog/${ITEM.tequila}`, {
        token,
        headers: { "if-match": String(before) },
        body: { active: false },
      });
      expect(r.status, "edit").toBe(status(edit));
      if (!edit) {
        expect(r.body.error?.code).toBe("FORBIDDEN_SCOPE");
        expect(await version(ITEM.tequila)).toBe(before);
      } else {
        // Put it back for the next actor.
        await api.call("PATCH", `/partner/catalog/${ITEM.tequila}`, {
          token,
          headers: { "if-match": String(before + 1) },
          body: { active: true },
        });
      }
    });
  }

  it("the platform can hide a provider's listing but never set its price", async () => {
    const token = await api.signIn(ACTOR.orgAdmin);
    const r = await api.call("PATCH", `/partner/catalog/${ITEM.tonic}`, {
      token,
      headers: { "if-match": String(await version(ITEM.tonic)) },
      body: { priceMinor: 1 },
    });
    expect(r.body.error?.code).toBe("FORBIDDEN_SCOPE");
  });

  it("an error never echoes internals", async () => {
    const r = await api.call("PATCH", `/partner/catalog/${ITEM.tequila}`, {
      token: await api.signIn(ACTOR.partnerHarbor),
      headers: { "if-match": String(await version(ITEM.tequila)) },
      body: { priceMinor: 1e12 },
    });
    expect(r.body.error?.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(r.body)).not.toMatch(/SELECT|catalog_items|price_minor|at .*\.ts/);
  });
});

describe("threat model on the API: sign-in switched off", () => {
  it("refuses every sign-in and every guarded route when no provider is configured", async () => {
    const app = await createApp(db, { authProvider: "none" });
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as { port: number };
    const off = client(`http://127.0.0.1:${port}/v1`);
    const r = await off.call("POST", "/auth/session", { body: { provider: "dev", userId: ACTOR.orgAdmin } });
    expect(r.body.error?.code).toBe("AUTH_REQUIRED");
    expect((await off.call("GET", "/admin/directory")).status).toBe(401);
    expect((await off.call("GET", "/catalog/items")).status).toBe(200);
    await app.close();
  });
});
