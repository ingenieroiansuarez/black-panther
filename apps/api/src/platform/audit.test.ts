import { migratedDatabase } from "../testing";
import { audit } from "./audit";

const db = await migratedDatabase();

describe("audit log", () => {
  it("records who ran which command, the outcome and the correlation id, in the command's transaction", async () => {
    await db.tx((c) =>
      audit(c, { actorId: "u1", command: "orders.accept", outcome: "OK", correlationId: "corr-0001" })
    );
    await expect(
      db.tx(async (c) => {
        await audit(c, {
          actorId: "u1",
          command: "orders.prepare",
          outcome: "OK",
          correlationId: "corr-0002",
        });
        throw new Error("the command failed after auditing");
      })
    ).rejects.toThrow();
    const rows = (
      await db.query("SELECT actor_id, command, outcome, error_code, correlation_id FROM audit_log")
    ).rows;
    expect(rows).toEqual([
      {
        actor_id: "u1",
        command: "orders.accept",
        outcome: "OK",
        error_code: null,
        correlation_id: "corr-0001",
      },
    ]);
  });

  it("refuses an outcome outside the allowed set", async () => {
    await expect(
      db.query(
        "INSERT INTO audit_log (actor_id, command, outcome, correlation_id) VALUES ('u1', 'x', 'MAYBE', 'c')"
      )
    ).rejects.toThrow(/check constraint/);
  });
});
