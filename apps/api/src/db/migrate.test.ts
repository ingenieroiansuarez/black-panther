import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshDatabase } from "../testing";
import { migrate } from "./migrate";

describe("migrations", () => {
  it("apply once, in order, and a second run applies nothing", async () => {
    const db = await freshDatabase();
    const first = await migrate(db);
    expect(first[0]).toBe("001_foundation.sql");
    expect(await migrate(db)).toEqual([]);
    const tables = await db.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1"
    );
    expect(tables.rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining(["audit_log", "idempotency_keys", "outbox", "schema_migrations"])
    );
  });

  it("two processes migrating at once apply each file exactly once", async () => {
    const db = await freshDatabase();
    const [a, b] = await Promise.all([migrate(db), migrate(db)]);
    expect([...a, ...b].filter((f) => f === "001_foundation.sql")).toHaveLength(1);
  });

  it("a failing migration leaves nothing half-applied", async () => {
    const db = await freshDatabase();
    const dir = mkdtempSync(join(tmpdir(), "bp-mig-"));
    writeFileSync(join(dir, "001_ok.sql"), "CREATE TABLE a (id int);");
    writeFileSync(join(dir, "002_bad.sql"), "CREATE TABLE b (id int); SELECT no_such_function();");
    await expect(migrate(db, dir)).rejects.toThrow(/002_bad.sql failed/);
    const names = await db.query<{ name: string }>("SELECT name FROM schema_migrations");
    expect(names.rows.map((r) => r.name)).toEqual(["001_ok.sql"]);
    const b = await db.query("SELECT to_regclass('public.b') AS t");
    expect(b.rows[0]!.t).toBeNull();
  });

  it("refuses a file that does not follow the naming rule", async () => {
    const db = await freshDatabase();
    const dir = mkdtempSync(join(tmpdir(), "bp-mig-"));
    writeFileSync(join(dir, "first.sql"), "SELECT 1;");
    await expect(migrate(db, dir)).rejects.toThrow(/must look like 001_name.sql/);
  });
});
