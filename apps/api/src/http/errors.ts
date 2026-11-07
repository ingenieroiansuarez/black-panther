import type { ErrorCode, ErrorEnvelope } from "@bp/contracts";
import { isDomainError } from "@bp/domain";

/** HTTP status for each docs/06 error code. Same mapping as the simulator (apps/simulator-api/src/world.ts). */
export const STATUS: Record<ErrorCode, number> = {
  AUTH_REQUIRED: 401,
  FORBIDDEN_SCOPE: 403,
  RESOURCE_NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  AVAILABILITY_CHANGED: 409,
  BOOKING_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  SUBSTITUTION_APPROVAL_REQUIRED: 409,
  PAYMENT_SIMULATED_DECLINE: 402,
  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

/** An error the API answers on purpose, with a stable code. */
export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
  }
  get status() {
    return STATUS[this.code];
  }
}

/**
 * Turns anything thrown into the docs/06 envelope. Unexpected errors never leak their message,
 * stack or SQL: the client gets INTERNAL_ERROR and the correlation id to report.
 */
export function toEnvelope(e: unknown, correlationId: string): { status: number; body: ErrorEnvelope } {
  if (e instanceof ApiError || isDomainError(e)) {
    const { code, message, details } = e;
    return {
      status: STATUS[code],
      body: { error: { code, message, correlationId, ...(details ? { details } : {}) } },
    };
  }
  return {
    status: 500,
    body: { error: { code: "INTERNAL_ERROR", message: "Unexpected server error", correlationId } },
  };
}
