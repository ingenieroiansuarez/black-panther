import { createHash, timingSafeEqual } from "node:crypto";
import type { SignInMethod } from "@bp/contracts";
import type { Database } from "../db/database";
import { ApiError } from "../http/errors";

/**
 * The seam for sign-in (ADR-026 §6). A provider checks credentials and answers with our user id; the
 * API never stores passwords or provider tokens. A real provider replaces DevAuthAdapter later.
 */
export interface AuthAdapter {
  readonly name: string;
  verify(credentials: Record<string, unknown>): Promise<{ userId: string }>;
  /** What the sign-in screen may offer, so apps never show a choice that cannot work. */
  methods(): Promise<SignInMethod[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Development sign-in: names a seeded user by id. It stands in for real sign-in the way the demo actor
 * switcher does in the prototype, and config refuses it in production. A deployment that others can
 * reach sets a shared demo access code, asked for before any demo account signs in (ADR-030).
 */
export class DevAuthAdapter implements AuthAdapter {
  readonly name = "dev";
  constructor(
    private readonly db: Database,
    private readonly accessCode: string | null = null
  ) {}

  async verify(credentials: Record<string, unknown>) {
    if (this.accessCode !== null) {
      const given = typeof credentials.accessCode === "string" ? credentials.accessCode : "";
      // Compared as digests, so the time taken says nothing about how much of the code matched.
      if (!timingSafeEqual(digest(given), digest(this.accessCode)))
        throw new ApiError("AUTH_REQUIRED", "Sign-in failed");
    }
    const userId = credentials.userId;
    if (typeof userId !== "string" || !UUID.test(userId)) {
      throw new ApiError("VALIDATION_FAILED", "userId must be a user id", { field: "userId" });
    }
    const { rowCount } = await this.db.query("SELECT 1 FROM users WHERE id = $1", [userId]);
    // The same answer for a malformed and an unknown user, so sign-in does not reveal who exists.
    if (rowCount !== 1) throw new ApiError("AUTH_REQUIRED", "Sign-in failed");
    return { userId };
  }

  /** The seeded demo accounts with the role each starts in: the development stand-in for a provider's buttons. */
  async methods(): Promise<SignInMethod[]> {
    const { rows } = await this.db.query<{
      userId: string;
      name: string;
      role: SignInMethod["accounts"][number]["role"];
    }>(
      `SELECT DISTINCT ON (u.id) u.id AS "userId", u.display_name AS name, m.role
         FROM users u JOIN memberships m ON m.user_id = u.id
        ORDER BY u.id, m.created_at, m.id`
    );
    return [
      this.accessCode === null
        ? { provider: "dev", accounts: rows }
        : { provider: "dev", accessCodeRequired: true, accounts: rows },
    ];
  }
}

/** No sign-in configured: every attempt is refused. */
export class NoAuthAdapter implements AuthAdapter {
  readonly name = "none";
  async verify(): Promise<{ userId: string }> {
    throw new ApiError("AUTH_REQUIRED", "Sign-in is not configured");
  }

  async methods(): Promise<SignInMethod[]> {
    return [];
  }
}
