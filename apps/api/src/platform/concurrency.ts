import { ApiError } from "../http/errors";

/**
 * Optimistic concurrency (docs/03 "Consistency"): a versioned update is written as
 * `UPDATE … SET …, version = version + 1 WHERE id = $1 AND version = $2`. If no row matched, someone
 * else changed the record first, and the caller must re-read and retry.
 */
export function assertVersionMatched(result: { rowCount: number | null }, what: string): void {
  if (result.rowCount !== 1) {
    throw new ApiError("VERSION_CONFLICT", `${what} was changed by someone else; reload and try again`);
  }
}
