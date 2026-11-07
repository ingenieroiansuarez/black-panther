import { DomainError } from "@bp/domain";
import { ApiError } from "../http/errors";
import { migratedDatabase } from "../testing";
import { runIdempotent } from "./idempotency";

const db = await migratedDatabase();
await db.query("CREATE TABLE widgets (id serial PRIMARY KEY, name text NOT NULL)");
const count = async () =>
  Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM widgets")).rows[0]!.n);
const input = (key: string, request: unknown = { name: "a" }) => ({
  actorId: "u1",
  key,
  request,
  correlationId: "corr-0001",
});

describe("idempotency keys", () => {
  it("runs a command once and replays the stored answer for a repeat", async () => {
    let runs = 0;
    const cmd = async () => {
      runs++;
      await db.query("SELECT 1");
      return { status: 201, body: { data: { n: runs } } };
    };
    const first = await db.tx((c) => runIdempotent(c, input("key-replay-1"), cmd));
    const again = await db.tx((c) => runIdempotent(c, input("key-replay-1"), cmd));
    expect(first).toEqual({ status: 201, body: { data: { n: 1 } }, replayed: false });
    expect(again).toEqual({ status: 201, body: { data: { n: 1 } }, replayed: true });
    expect(runs).toBe(1);
  });

  it("treats key order in the request as the same request", async () => {
    const cmd = async () => ({ status: 200, body: {} });
    await db.tx((c) => runIdempotent(c, input("key-order-1", { a: 1, b: [1, { c: 2, d: 3 }] }), cmd));
    const again = await db.tx((c) =>
      runIdempotent(c, input("key-order-1", { b: [1, { d: 3, c: 2 }], a: 1 }), cmd)
    );
    expect(again.replayed).toBe(true);
  });

  it("refuses the same key for a different request", async () => {
    const cmd = async () => ({ status: 200, body: {} });
    await db.tx((c) => runIdempotent(c, input("key-conflict-1", { name: "a" }), cmd));
    await expect(
      db.tx((c) => runIdempotent(c, input("key-conflict-1", { name: "b" }), cmd))
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
  });

  it("keys are per actor", async () => {
    const cmd = async () => ({ status: 200, body: { who: "first" } });
    await db.tx((c) => runIdempotent(c, input("key-actor-1"), cmd));
    const other = await db.tx((c) =>
      runIdempotent(c, { ...input("key-actor-1"), actorId: "u2" }, async () => ({
        status: 200,
        body: { who: "second" },
      }))
    );
    expect(other).toMatchObject({ replayed: false, body: { who: "second" } });
  });

  it("remembers a domain refusal and rolls back what the command wrote before refusing", async () => {
    const before = await count();
    const refuse = async () => {
      await db.query("SELECT 1");
      throw new DomainError("AVAILABILITY_CHANGED", "Only 1 left");
    };
    const first = await db.tx(async (c) =>
      runIdempotent(c, input("key-refused-1"), async () => {
        await c.query("INSERT INTO widgets (name) VALUES ('half-done')");
        return refuse();
      })
    );
    expect(first).toMatchObject({
      status: 409,
      replayed: false,
      body: { error: { code: "AVAILABILITY_CHANGED" } },
    });
    expect(await count()).toBe(before);
    let ranAgain = false;
    const again = await db.tx((c) =>
      runIdempotent(c, input("key-refused-1"), async () => {
        ranAgain = true;
        return { status: 200, body: {} };
      })
    );
    expect(again).toMatchObject({ status: 409, replayed: true });
    expect(ranAgain).toBe(false);
  });

  it("does not remember a transient failure, so the retry runs", async () => {
    await expect(
      db.tx((c) =>
        runIdempotent(c, input("key-transient-1"), async () => {
          throw new ApiError("DEPENDENCY_UNAVAILABLE", "timeout");
        })
      )
    ).rejects.toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    await expect(
      db.tx((c) =>
        runIdempotent(c, input("key-transient-2"), async () => {
          throw new Error("boom");
        })
      )
    ).rejects.toThrow("boom");
    const retry = await db.tx((c) =>
      runIdempotent(c, input("key-transient-1"), async () => ({ status: 201, body: {} }))
    );
    expect(retry.replayed).toBe(false);
  });

  it("two concurrent requests with the same key run the command once", async () => {
    const before = await count();
    const cmd = (c: import("pg").PoolClient) => async () => {
      await c.query("INSERT INTO widgets (name) VALUES ('once')");
      await new Promise((r) => setTimeout(r, 50));
      return { status: 201, body: { ok: true } };
    };
    const results = await Promise.all([
      db.tx((c) => runIdempotent(c, input("key-race-1"), cmd(c))),
      db.tx((c) => runIdempotent(c, input("key-race-1"), cmd(c))),
    ]);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect(await count()).toBe(before + 1);
  });

  it("rejects keys that are too short or too long", async () => {
    const cmd = async () => ({ status: 200, body: {} });
    for (const key of ["short", "x".repeat(129)]) {
      await expect(db.tx((c) => runIdempotent(c, input(key), cmd))).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    }
  });
});
