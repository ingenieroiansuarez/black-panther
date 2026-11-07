import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Actor, Role } from "@bp/contracts";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";

/** Sessions last a working day; signing in again is cheap with a development provider. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface Membership {
  id: string;
  role: Role;
  organizationId: string | null;
  organizationName: string | null;
}

/** Who is calling, in which context. `actor` is the shape @bp/domain authorizes against. */
export interface Principal {
  sessionId: string;
  userId: string;
  name: string;
  membership: Membership;
  actor: Actor;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest();

const MEMBERSHIP_SQL = `
  SELECT m.id, m.role, m.organization_id, o.name AS organization_name
    FROM memberships m LEFT JOIN organizations o ON o.id = m.organization_id`;

interface MembershipRow {
  id: string;
  role: Role;
  organization_id: string | null;
  organization_name: string | null;
}
const toMembership = (r: MembershipRow): Membership => ({
  id: r.id,
  role: r.role,
  organizationId: r.organization_id,
  organizationName: r.organization_name,
});

export async function membershipsOf(db: Queryable, userId: string): Promise<Membership[]> {
  const { rows } = await db.query<MembershipRow>(
    `${MEMBERSHIP_SQL} WHERE m.user_id = $1 ORDER BY m.created_at, m.id`,
    [userId]
  );
  return rows.map(toMembership);
}

/**
 * Opens a session for a verified user. The context is the membership asked for (it must be the
 * user's), or the user's first one. Returns the bearer token once; only its hash is stored.
 */
export async function openSession(
  db: Database,
  userId: string,
  provider: string,
  membershipId?: string
): Promise<{ token: string; expiresAt: string }> {
  const memberships = await membershipsOf(db, userId);
  const chosen = membershipId ? memberships.find((m) => m.id === membershipId) : memberships[0];
  if (!chosen) {
    throw membershipId
      ? new ApiError("FORBIDDEN_SCOPE", "That membership is not yours")
      : new ApiError("FORBIDDEN_SCOPE", "This user has no membership");
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.query(
    "INSERT INTO sessions (token_hash, id, user_id, membership_id, provider, expires_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [hashToken(token), randomUUID(), userId, chosen.id, provider, expiresAt]
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

/** The principal behind a bearer token, or AUTH_REQUIRED for a missing, unknown, expired or revoked one. */
export async function resolveSession(db: Queryable, token: string | undefined): Promise<Principal> {
  if (!token) throw new ApiError("AUTH_REQUIRED", "Sign in first");
  const { rows } = await db.query<
    MembershipRow & { session_id: string; user_id: string; display_name: string }
  >(
    `SELECT s.id AS session_id, u.id AS user_id, u.display_name, m.id, m.role, m.organization_id, o.name AS organization_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN memberships m ON m.id = s.membership_id AND m.user_id = s.user_id
       LEFT JOIN organizations o ON o.id = m.organization_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [hashToken(token)]
  );
  const r = rows[0];
  if (!r) throw new ApiError("AUTH_REQUIRED", "Your session has ended; sign in again");
  const membership = toMembership(r);
  return {
    sessionId: r.session_id,
    userId: r.user_id,
    name: r.display_name,
    membership,
    actor: {
      id: r.user_id,
      name: r.display_name,
      role: membership.role,
      organizationId: membership.organizationId,
    },
  };
}

/** Moves a session to another of the same user's memberships (docs/06 POST /session/switch-context). */
export async function switchContext(db: Database, principal: Principal, membershipId: string): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE sessions SET membership_id = $2
      WHERE id = $1 AND EXISTS (SELECT 1 FROM memberships WHERE id = $2 AND user_id = $3)`,
    [principal.sessionId, membershipId, principal.userId]
  );
  if (rowCount !== 1) throw new ApiError("FORBIDDEN_SCOPE", "That membership is not yours");
}

export async function revokeSession(db: Database, sessionId: string): Promise<void> {
  await db.query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [sessionId]);
}
