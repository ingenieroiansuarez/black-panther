import { Body, Controller, Delete, Get, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import { CreateSession, SwitchContext, type Actor, type Me } from "@bp/contracts";
import { Database } from "../db/database";
import { parseInput } from "../http/validate";
import type { AuthAdapter } from "./auth-adapter";
import { AuthGuard, CurrentPrincipal } from "./auth.guard";
import {
  membershipsOf,
  openSession,
  resolveSession,
  revokeSession,
  switchContext,
  type Principal,
} from "./sessions";

export const AUTH_ADAPTER = Symbol("AuthAdapter");

const meOf = (p: Principal): Me => ({
  user: { id: p.userId, name: p.name },
  membership: p.membership,
  actor: p.actor,
});

/** docs/06 Identity: sign in and out, who am I, and which context I act in. */
@Controller()
export class IdentityController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AUTH_ADAPTER) private readonly auth: AuthAdapter
  ) {}

  /** Public: the sign-in screen asks before anyone is signed in. */
  @Get("auth/methods")
  async methods() {
    return { data: await this.auth.methods() };
  }

  @Post("auth/session")
  @HttpCode(201)
  async signIn(@Body() body: unknown) {
    const input = parseInput(CreateSession, body);
    const { userId } = await this.auth.verify(input);
    const grant = await openSession(this.db, userId, this.auth.name, input.membershipId);
    return { data: { ...grant, me: meOf(await resolveSession(this.db, grant.token)) } };
  }

  @Delete("auth/session")
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async signOut(@CurrentPrincipal() p: Principal) {
    await revokeSession(this.db, p.sessionId);
  }

  @Get("me")
  @UseGuards(AuthGuard)
  me(@CurrentPrincipal() p: Principal) {
    return { data: meOf(p) };
  }

  @Get("me/memberships")
  @UseGuards(AuthGuard)
  async memberships(@CurrentPrincipal() p: Principal) {
    return { data: await membershipsOf(this.db, p.userId) };
  }

  @Post("session/switch-context")
  @UseGuards(AuthGuard)
  @HttpCode(200)
  async switch(@CurrentPrincipal() p: Principal, @Body() body: unknown) {
    // PostgreSQL returns uuids in lowercase; compare in that form.
    const membershipId = parseInput(SwitchContext, body).membershipId.toLowerCase();
    await switchContext(this.db, p, membershipId);
    const memberships = await membershipsOf(this.db, p.userId);
    const membership = memberships.find((m) => m.id === membershipId)!;
    return {
      data: meOf({
        ...p,
        membership,
        actor: { ...p.actor, role: membership.role, organizationId: membership.organizationId },
      }),
    };
  }

  /** The people who share the caller's organization, names only; someone without one sees themselves. */
  @Get("partner/team")
  @UseGuards(AuthGuard)
  async team(@CurrentPrincipal() p: Principal): Promise<{ data: Actor[] }> {
    if (!p.actor.organizationId) return { data: [p.actor] };
    const { rows } = await this.db.query<{ id: string; name: string; role: Actor["role"] }>(
      `SELECT u.id, u.display_name AS name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = $1 ORDER BY u.id, m.created_at`,
      [p.actor.organizationId]
    );
    return {
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        organizationId: p.actor.organizationId,
      })),
    };
  }
}
