/* eslint-disable @typescript-eslint/no-explicit-any -- SSE frames are inspected loosely in tests. */
import { randomUUID } from "node:crypto";
import { ACTOR, ITEM } from "@bp/api-client";
import { client, demoDatabase, startApi } from "../testing";
import { appendEvent } from "./outbox";

const db = await demoDatabase();
const { base } = await startApi(db, { eventPollMs: 25 });
const api = client(base);

interface Frame {
  event: string;
  id?: number;
  data: any;
}

/** Opens /events/stream and collects its frames until closed. */
async function listen(token: string, opts: { query?: string; lastEventId?: string } = {}) {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/events/stream${opts.query ?? ""}`, {
    headers: {
      authorization: `Bearer ${token}`,
      ...(opts.lastEventId ? { "last-event-id": opts.lastEventId } : {}),
    },
    signal: ctrl.signal,
  });
  const frames: Frame[] = [];
  if (res.ok) {
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            // The server ended the stream (marked so tests can wait for it).
            frames.push({ event: "closed", data: null });
            break;
          }
          buf += dec.decode(value, { stream: true });
          for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const f: Partial<Frame> = {};
            for (const line of block.split("\n")) {
              if (line.startsWith("event: ")) f.event = line.slice(7);
              else if (line.startsWith("id: ")) f.id = Number(line.slice(4));
              else if (line.startsWith("data: ")) f.data = JSON.parse(line.slice(6));
            }
            if (f.event) frames.push(f as Frame);
          }
        }
      } catch {
        // aborted
      }
    })();
  }
  const until = async (pred: (f: Frame) => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = frames.find(pred);
      if (hit) return hit;
      if (Date.now() > end) throw new Error(`no matching frame in ${JSON.stringify(frames)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { res, frames, until, close: () => ctrl.abort() };
}

async function customer() {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Test customer')", [id]);
  await db.query(
    "INSERT INTO memberships (id, user_id, organization_id, role) VALUES ($1, $2, NULL, 'CUSTOMER')",
    [randomUUID(), id]
  );
  const token = await api.signIn(id);
  const call = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    api.call(method, path, {
      token,
      ...(body !== undefined ? { body } : {}),
      ...(headers ? { headers } : {}),
    });
  return { id, token, call };
}
type Customer = Awaited<ReturnType<typeof customer>>;

async function buyTequila(who: Customer) {
  const address = (
    await who.call("POST", "/addresses", {
      label: "Home",
      line1: "1 Test Way",
      city: "San Diego",
      postalCode: "92101",
    })
  ).body.data.id;
  await who.call("POST", "/cart/lines", { itemId: ITEM.tequila, quantity: 1 });
  const cart = (await who.call("GET", "/cart")).body.data;
  const cs = await who.call(
    "POST",
    "/checkout/sessions",
    { cartId: cart.id, selectedLineIds: cart.lines.map((l: { id: string }) => l.id), mode: "COMBINED" },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  const done = await who.call(
    "POST",
    `/checkout/sessions/${cs.body.data.id}/confirm`,
    {
      addressId: address,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    { "idempotency-key": `k-${randomUUID()}` }
  );
  expect(done.body.data?.state, JSON.stringify(done.body)).toBe("COMPLETED");
  return done.body.data.orderIds[0] as string;
}

const settle = () => new Promise((r) => setTimeout(r, 200));

describe("live events (GET /events/stream)", () => {
  it("needs a session and a well-formed cursor", async () => {
    expect((await fetch(`${base}/events/stream`)).status).toBe(401);
    const who = await customer();
    for (const bad of ["-1", "abc", "1.5", "99999999999999999999"]) {
      const s = await listen(who.token, { query: `?cursor=${bad}` });
      expect(s.res.status, bad).toBe(422);
    }
  });

  it("each person hears only about their own records; platform roles get the journal", async () => {
    const a = await customer();
    const b = await customer();
    const sa = await listen(a.token);
    const sb = await listen(b.token);
    const store = await listen(await api.signIn(ACTOR.partnerHarbor));
    const other = await listen(await api.signIn(ACTOR.partnerGaslamp));
    const support = await listen(await api.signIn(ACTOR.support));
    try {
      for (const s of [sa, sb, store, other, support]) {
        expect(s.res.headers.get("content-type")).toMatch(/^text\/event-stream/);
        await s.until((f) => f.event === "hello");
      }
      const ticket = (await a.call("POST", "/tickets", { orderId: null, message: "A private question" })).body
        .data;
      const mine = await sa.until((f) => f.data?.aggregateId === ticket.id);
      expect(mine.event).toBe("change");
      expect(mine.id).toBe(mine.data.position);
      expect(Object.keys(mine.data).sort()).toEqual([
        "aggregateId",
        "aggregateType",
        "occurredAt",
        "position",
        "topic",
      ]);
      expect(mine.data).toMatchObject({ topic: "ticket.opened", aggregateType: "Ticket" });
      const journal = await support.until((f) => f.data?.aggregateId === ticket.id);
      expect(journal.event).toBe("domain");
      expect(journal.data).toMatchObject({ topic: "ticket.opened", correlationId: expect.any(String) });
      expect(journal.data).toHaveProperty("payload");

      const orderId = await buyTequila(a);
      await sa.until((f) => f.data?.aggregateId === orderId);
      await store.until((f) => f.data?.aggregateId === orderId && f.event === "change");
      await support.until((f) => f.data?.aggregateId === orderId);
      await settle();
      // Another customer and another store hear nothing about either.
      expect(sb.frames.map((f) => f.event)).toEqual(["hello"]);
      expect(other.frames.filter((f) => [ticket.id, orderId].includes(f.data?.aggregateId))).toEqual([]);
      expect(store.frames.filter((f) => f.data?.aggregateId === ticket.id)).toEqual([]);
      // Nobody hears the conversation itself.
      expect(JSON.stringify(support.frames)).not.toContain("A private question");
    } finally {
      for (const s of [sa, sb, store, other, support]) s.close();
    }
  });

  it("resuming from a cursor replays what was missed, once, in order", async () => {
    const a = await customer();
    const live = await listen(a.token);
    let first: Frame;
    try {
      await live.until((f) => f.event === "hello");
      await a.call("POST", "/tickets", { orderId: null, message: "First" });
      await a.call("POST", "/tickets", { orderId: null, message: "Second" });
      await live.until(
        (f) => f.event === "change" && live.frames.filter((g) => g.event === "change").length >= 4
      );
      first = live.frames.find((f) => f.event === "change")!;
    } finally {
      live.close();
    }
    const seen = live.frames.filter((f) => f.event === "change").map((f) => f.id);
    for (const how of [{ query: `?cursor=${first.id! - 1}` }, { lastEventId: String(first.id! - 1) }]) {
      const again = await listen(a.token, how);
      try {
        const hello = await again.until((f) => f.event === "hello");
        expect(hello.data.cursor).toBe(first.id! - 1);
        await again.until((f) => f.id === seen[seen.length - 1]);
        await settle();
        const ids = again.frames.filter((f) => f.event === "change").map((f) => f.id);
        expect(ids).toEqual(seen);
      } finally {
        again.close();
      }
    }
  });

  it("a stock level keeps its own audience; customers hear only that availability changed", async () => {
    const who = await customer();
    const s = await listen(who.token);
    const store = await listen(await api.signIn(ACTOR.partnerHarbor));
    try {
      await s.until((f) => f.event === "hello");
      await store.until((f) => f.event === "hello");
      const cid = `t-${randomUUID()}`;
      await db.tx(async (c) => {
        const e = { aggregateId: ITEM.tequila, payload: {}, correlationId: cid };
        await appendEvent(c, { ...e, topic: "inventory.adjusted", aggregateType: "Inventory" });
        await appendEvent(c, { ...e, topic: "catalog.listing_updated", aggregateType: "CatalogItem" });
      });
      await s.until(
        (f) => f.data?.topic === "catalog.listing_updated" && f.data?.aggregateId === ITEM.tequila
      );
      await store.until(
        (f) => f.data?.topic === "inventory.adjusted" && f.data?.aggregateId === ITEM.tequila
      );
      // The customer hears that what they can buy changed, never the store's count.
      await s.until(
        (f) => f.data?.topic === "catalog.availability_changed" && f.data?.aggregateId === ITEM.tequila
      );
      await settle();
      expect(s.frames.filter((f) => f.data?.topic === "inventory.adjusted")).toEqual([]);
      expect(s.frames.find((f) => f.data?.topic === "catalog.availability_changed")!.data).not.toHaveProperty(
        "payload"
      );
    } finally {
      s.close();
      store.close();
    }
  });

  it("switching to another profile ends the stream", async () => {
    const id = randomUUID();
    const customerMembership = randomUUID();
    const staffMembership = randomUUID();
    await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Two hats')", [id]);
    await db.query(
      `INSERT INTO memberships (id, user_id, organization_id, role) VALUES
         ($1, $3, NULL, 'CUSTOMER'),
         ($2, $3, (SELECT provider_id FROM catalog_items WHERE id = $4), 'PARTNER_STAFF')`,
      [customerMembership, staffMembership, id, ITEM.tequila]
    );
    const token = await api.signIn(id, customerMembership);
    const s = await listen(token);
    await s.until((f) => f.event === "hello");
    expect(
      (await api.call("POST", "/session/switch-context", { token, body: { membershipId: staffMembership } }))
        .status
    ).toBe(200);
    // The next published event finds the profile changed and closes the stream before sending it.
    await db.tx((c) =>
      appendEvent(c, {
        topic: "catalog.listing_updated",
        aggregateType: "CatalogItem",
        aggregateId: ITEM.tequila,
        payload: {},
        correlationId: `t-${randomUUID()}`,
      })
    );
    await s.until((f) => f.event === "closed");
    expect(s.frames.map((f) => f.event)).toEqual(["hello", "closed"]);
  });

  it("a delivery offer reaches only the driver it was offered to", async () => {
    const who = await customer();
    const orderId = await buyTequila(who);
    const staff = async (actor: string, method: string, path: string, body?: unknown) =>
      api.call(method, path, { token: await api.signIn(actor), ...(body !== undefined ? { body } : {}) });
    for (const step of ["accept", "preparing", "ready"])
      await staff(ACTOR.partnerHarbor, "POST", `/partner/orders/${orderId}/${step}`, {});
    const delivery = ((await staff(ACTOR.dispatcher, "GET", "/deliveries")).body.data as any[]).find(
      (d) => d.orderId === orderId
    );
    await staff(ACTOR.driverA, "PUT", "/driver/availability", { online: true });
    const a = await listen(await api.signIn(ACTOR.driverA));
    const b = await listen(await api.signIn(ACTOR.driverB));
    try {
      await a.until((f) => f.event === "hello");
      await b.until((f) => f.event === "hello");
      const offered = await staff(ACTOR.dispatcher, "POST", `/deliveries/${delivery.id}/offers`, {
        driverId: ACTOR.driverA,
      });
      expect(offered.status, JSON.stringify(offered.body)).toBe(200);
      await a.until((f) => f.data?.aggregateId === delivery.id);
      await settle();
      expect(b.frames.filter((f) => f.data?.aggregateId === delivery.id)).toEqual([]);
    } finally {
      a.close();
      b.close();
    }
  });
});
