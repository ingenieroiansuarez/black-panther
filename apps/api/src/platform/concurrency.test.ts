import { migratedDatabase } from "../testing";
import { assertVersionMatched } from "./concurrency";

const db = await migratedDatabase();
await db.query(
  "CREATE TABLE plans (id text PRIMARY KEY, title text NOT NULL, version integer NOT NULL DEFAULT 1)"
);
await db.query("INSERT INTO plans (id, title) VALUES ('p1', 'first')");

const update = (title: string, expected: number) =>
  db.tx(async (c) => {
    const r = await c.query(
      "UPDATE plans SET title = $1, version = version + 1 WHERE id = 'p1' AND version = $2",
      [title, expected]
    );
    assertVersionMatched(r, "The plan");
  });

describe("optimistic concurrency", () => {
  it("an update against a stale version is refused with VERSION_CONFLICT and changes nothing", async () => {
    await update("second", 1);
    await expect(update("stale", 1)).rejects.toMatchObject({ code: "VERSION_CONFLICT", status: 409 });
    const row = (await db.query("SELECT title, version FROM plans WHERE id = 'p1'")).rows[0];
    expect(row).toEqual({ title: "second", version: 2 });
  });

  it("of two concurrent updates from the same version, exactly one wins", async () => {
    const results = await Promise.allSettled([update("a", 2), update("b", 2)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  });
});
