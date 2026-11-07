import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { isDomainError } from "@bp/domain";
import type { ErrorCode } from "@bp/contracts";
import { ApiError, toEnvelope } from "../http/errors";

/** Transient failures are not remembered under a key, so a retry can still succeed (same rule as the simulator). */
const TRANSIENT: readonly ErrorCode[] = ["DEPENDENCY_UNAVAILABLE", "RATE_LIMITED", "INTERNAL_ERROR"];

export interface IdempotentResult {
  status: number;
  body: unknown;
  replayed: boolean;
}

/** Canonical JSON: object keys sorted, so the same request always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const requestHash = (request: unknown) =>
  createHash("sha256").update(canonical(request)).digest("hex");

/**
 * Runs a command once per (actor, key), inside the caller's transaction (docs/12 "Reliability").
 *
 * - First call: runs `fn`, stores its answer with the key, all in the same transaction.
 * - Repeat with the same request: returns the stored answer, `replayed: true`, and runs nothing.
 * - Same key, different request: IDEMPOTENCY_CONFLICT.
 * - A domain refusal is remembered too (its writes are rolled back to a savepoint first), so a
 *   retry gets the same answer. Transient failures are thrown and not remembered.
 *
 * Concurrent calls with the same key are serialized by a transaction-scoped advisory lock.
 */
export async function runIdempotent(
  client: PoolClient,
  input: { actorId: string; key: string; request: unknown; correlationId: string },
  fn: () => Promise<{ status: number; body: unknown }>
): Promise<IdempotentResult> {
  const { actorId, key, correlationId } = input;
  if (key.length < 8 || key.length > 128) {
    throw new ApiError("VALIDATION_FAILED", "Idempotency-Key must be 8 to 128 characters");
  }
  const hash = requestHash(input.request);
  // A hash collision only makes two unrelated keys wait for each other; it never mixes their answers.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [actorId, key]);
  const prior = await client.query<{ request_hash: string; status: number; response: unknown }>(
    "SELECT request_hash, status, response FROM idempotency_keys WHERE actor_id = $1 AND key = $2",
    [actorId, key]
  );
  const row = prior.rows[0];
  if (row) {
    if (row.request_hash !== hash) {
      throw new ApiError(
        "IDEMPOTENCY_CONFLICT",
        "This Idempotency-Key was already used for a different request"
      );
    }
    return { status: row.status, body: row.response, replayed: true };
  }

  await client.query("SAVEPOINT idempotent_command");
  let result: { status: number; body: unknown };
  try {
    result = await fn();
    await client.query("RELEASE SAVEPOINT idempotent_command");
  } catch (e) {
    if (!(e instanceof ApiError || isDomainError(e)) || TRANSIENT.includes(e.code)) throw e;
    await client.query("ROLLBACK TO SAVEPOINT idempotent_command");
    result = toEnvelope(e, correlationId);
  }
  await client.query(
    "INSERT INTO idempotency_keys (actor_id, key, request_hash, status, response) VALUES ($1, $2, $3, $4, $5)",
    [actorId, key, hash, result.status, JSON.stringify(result.body)]
  );
  return { ...result, replayed: false };
}
