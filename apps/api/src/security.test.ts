import { randomUUID } from "node:crypto";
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

  /** M6.3: [shop (cart, orders, wallet), read provider orders]. */
  const COMMERCE: Record<string, [boolean, boolean]> = {
    [ACTOR.customerA]: [true, false],
    [ACTOR.partnerHarbor]: [false, true],
    [ACTOR.partnerGaslamp]: [false, true],
    [ACTOR.bartender1]: [false, true],
    [ACTOR.driverA]: [false, false],
    [ACTOR.driverB]: [false, false],
    [ACTOR.dispatcher]: [false, true],
    [ACTOR.support]: [false, true],
    [ACTOR.orgAdmin]: [false, true],
    [ACTOR.partnerEventCo]: [false, true],
    [ACTOR.djCoastal]: [false, true],
  };
  it("commerce: only customers shop; only provider and platform roles read provider orders", async () => {
    expect(Object.keys(COMMERCE).sort()).toEqual(ACTORS.map((a) => a.id).sort());
    for (const a of ACTORS) {
      const [shop, orders] = COMMERCE[a.id]!;
      const token = await api.signIn(a.id);
      for (const path of ["/cart", "/orders", "/wallet", "/addresses", "/substitutions"])
        expect((await api.call("GET", path, { token })).status, `${a.name} ${path}`).toBe(shop ? 200 : 403);
      for (const path of ["/partner/orders", "/partner/substitutions"])
        expect((await api.call("GET", path, { token })).status, `${a.name} ${path}`).toBe(orders ? 200 : 403);
    }
  });

  /** M6.4: [inventory, bookings, deliveries, list drivers, own driver status]. */
  const FULFILLMENT: Record<string, [boolean, boolean, boolean, boolean, boolean]> = {
    [ACTOR.customerA]: [false, false, false, false, false],
    [ACTOR.partnerHarbor]: [true, false, true, false, false],
    [ACTOR.partnerGaslamp]: [true, false, true, false, false],
    [ACTOR.bartender1]: [false, true, false, false, false],
    [ACTOR.driverA]: [false, false, true, false, true],
    [ACTOR.driverB]: [false, false, true, false, true],
    [ACTOR.dispatcher]: [false, true, true, true, false],
    [ACTOR.support]: [false, true, true, false, false],
    [ACTOR.orgAdmin]: [true, true, true, true, false],
    [ACTOR.partnerEventCo]: [true, false, true, false, false],
    [ACTOR.djCoastal]: [false, true, false, false, false],
  };
  it("fulfillment: each role reads only the queues its job needs", async () => {
    expect(Object.keys(FULFILLMENT).sort()).toEqual(ACTORS.map((a) => a.id).sort());
    const paths = [
      "/partner/inventory",
      "/partner/bookings",
      "/deliveries",
      "/dispatch/drivers",
      "/driver/status",
    ];
    for (const a of ACTORS) {
      const token = await api.signIn(a.id);
      for (const [i, path] of paths.entries())
        expect((await api.call("GET", path, { token })).status, `${a.name} ${path}`).toBe(
          FULFILLMENT[a.id]![i] ? 200 : 403
        );
    }
  });

  it("events: only customers plan events; every role but drivers and dispatch reads the events queue; only the platform admin decides changes", async () => {
    // [plan (own events), events queue and revisions (event.read), decide revisions (event.approve)]
    const EVENTS: Record<string, [boolean, boolean, boolean]> = {
      [ACTOR.customerA]: [true, false, false],
      [ACTOR.partnerHarbor]: [false, true, false],
      [ACTOR.partnerGaslamp]: [false, true, false],
      [ACTOR.bartender1]: [false, true, false],
      [ACTOR.driverA]: [false, false, false],
      [ACTOR.driverB]: [false, false, false],
      [ACTOR.dispatcher]: [false, false, false],
      [ACTOR.support]: [false, true, false],
      [ACTOR.orgAdmin]: [false, true, true],
      [ACTOR.partnerEventCo]: [false, true, false],
      [ACTOR.djCoastal]: [false, true, false],
    };
    expect(Object.keys(EVENTS).sort()).toEqual(ACTORS.map((a) => a.id).sort());
    for (const a of ACTORS) {
      const [plan, queue, decide] = EVENTS[a.id]!;
      const token = await api.signIn(a.id);
      expect((await api.call("GET", "/events", { token })).status, `${a.name} /events`).toBe(
        plan ? 200 : 403
      );
      const draft = await api.call("POST", "/event-drafts", { token, body: {} });
      expect(draft.status, `${a.name} POST /event-drafts`).toBe(plan ? 201 : 403);
      expect((await api.call("GET", "/partner/events", { token })).status, `${a.name} /partner/events`).toBe(
        queue ? 200 : 403
      );
      expect(
        (await api.call("GET", "/events/" + randomUUID() + "/revisions", { token })).status,
        a.name
      ).toBe(plan ? 404 : 403);
      expect((await api.call("GET", "/partner/event-revisions", { token })).status, a.name).toBe(
        queue ? 200 : 403
      );
      const decision = await api.call("POST", `/partner/event-revisions/${randomUUID()}/decision`, {
        token,
        body: { approve: true, note: "" },
      });
      // Authorization comes first: an approver learns the revision doesn't exist, nobody else does.
      expect(decision.status, `${a.name} decision`).toBe(decide ? 404 : 403);
    }
  });

  it("support: only customers open tickets; only support and the platform admin work the queue", async () => {
    // [own tickets, support queue (ticket.read)]
    const SUPPORT: Record<string, [boolean, boolean]> = {
      [ACTOR.customerA]: [true, false],
      [ACTOR.partnerHarbor]: [false, false],
      [ACTOR.partnerGaslamp]: [false, false],
      [ACTOR.bartender1]: [false, false],
      [ACTOR.driverA]: [false, false],
      [ACTOR.driverB]: [false, false],
      [ACTOR.dispatcher]: [false, false],
      [ACTOR.support]: [false, true],
      [ACTOR.orgAdmin]: [false, true],
      [ACTOR.partnerEventCo]: [false, false],
      [ACTOR.djCoastal]: [false, false],
    };
    expect(Object.keys(SUPPORT).sort()).toEqual(ACTORS.map((a) => a.id).sort());
    for (const a of ACTORS) {
      const [own, queue] = SUPPORT[a.id]!;
      const token = await api.signIn(a.id);
      expect((await api.call("GET", "/tickets", { token })).status, `${a.name} /tickets`).toBe(
        own ? 200 : 403
      );
      expect((await api.call("GET", "/support/tickets", { token })).status, `${a.name} queue`).toBe(
        queue ? 200 : 403
      );
      const resolve = await api.call("POST", `/support/tickets/${randomUUID()}/resolve`, {
        token,
        body: { action: "NO_ACTION", note: "x" },
      });
      expect(resolve.status, `${a.name} resolve`).toBe(queue ? 404 : 403);
    }
  });

  it("notifications: every role with something to hear has a feed; only organizers read timelines", async () => {
    // [notification feed, event timeline]
    const NOTIFY: Record<string, [boolean, boolean]> = {
      [ACTOR.customerA]: [true, true],
      [ACTOR.partnerHarbor]: [true, false],
      [ACTOR.partnerGaslamp]: [true, false],
      [ACTOR.bartender1]: [true, false],
      [ACTOR.driverA]: [false, false],
      [ACTOR.driverB]: [false, false],
      [ACTOR.dispatcher]: [true, false],
      [ACTOR.support]: [true, false],
      [ACTOR.orgAdmin]: [true, false],
      [ACTOR.partnerEventCo]: [true, false],
      [ACTOR.djCoastal]: [true, false],
    };
    expect(Object.keys(NOTIFY).sort()).toEqual(ACTORS.map((a) => a.id).sort());
    for (const a of ACTORS) {
      const [feed, timeline] = NOTIFY[a.id]!;
      const token = await api.signIn(a.id);
      expect((await api.call("GET", "/notifications", { token })).status, `${a.name} feed`).toBe(
        feed ? 200 : 403
      );
      const read = await api.call("POST", "/notifications/read", { token, body: { upToSequence: 0 } });
      expect(read.status, `${a.name} read`).toBe(feed ? 200 : 403);
      // An organizer learns the event doesn't exist; nobody else does.
      expect(
        (await api.call("GET", `/events/${randomUUID()}/timeline`, { token })).status,
        `${a.name} timeline`
      ).toBe(timeline ? 404 : 403);
    }
  });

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
