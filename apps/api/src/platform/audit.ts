import type { Queryable } from "../db/database";

/** Appends one audit record for a command: who, what, outcome and correlation id. Never its arguments (docs/12). */
export async function audit(
  client: Queryable,
  e: {
    actorId: string;
    command: string;
    outcome: "OK" | "REFUSED" | "FAILED";
    errorCode?: string;
    correlationId: string;
  }
): Promise<void> {
  await client.query(
    "INSERT INTO audit_log (actor_id, command, outcome, error_code, correlation_id) VALUES ($1, $2, $3, $4, $5)",
    [e.actorId, e.command, e.outcome, e.errorCode ?? null, e.correlationId]
  );
}
