import { ACTOR, ACTORS } from "@bp/api-client";
import { Me, SessionGrant, SignInMethod } from "@bp/contracts";
import { loadConfig } from "../config";
import { client, demoDatabase, startApi } from "../testing";

const db = await demoDatabase();
const api = client((await startApi(db)).base);

describe("identity: sign-in, sessions and context", () => {
  it("every demo actor signs in with the development provider and is who the simulator says", async () => {
    for (const a of ACTORS) {
      const r = await api.call("POST", "/auth/session", { body: { provider: "dev", userId: a.id } });
      expect(r.status, a.name).toBe(201);
      const grant = SessionGrant.parse(r.body.data);
      expect(grant.me.actor).toEqual(a);
      const me = await api.call("GET", "/me", { token: grant.token });
      expect(Me.parse(me.body.data).actor).toEqual(a);
    }
  });

  it("stores only a hash of the token", async () => {
    const token = await api.signIn(ACTOR.customerA);
    const { rows } = await db.query("SELECT token_hash::text AS h FROM sessions");
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(Buffer.from(token).toString("hex"));
  });

  it("refuses an unknown user, a malformed request and an unsupported provider without saying why", async () => {
    const unknown = await api.call("POST", "/auth/session", {
      body: { provider: "dev", userId: "e0000000-0000-4000-8000-0000000000ff" },
    });
    expect(unknown).toMatchObject({
      status: 401,
      body: { error: { code: "AUTH_REQUIRED", message: "Sign-in failed" } },
    });
    for (const body of [
      { provider: "dev", userId: "not-a-uuid" },
      { provider: "google", userId: ACTOR.customerA },
      {},
    ]) {
      expect((await api.call("POST", "/auth/session", { body })).body.error?.code, JSON.stringify(body)).toBe(
        "VALIDATION_FAILED"
      );
    }
  });

  it("requires a live bearer token: missing, forged, signed-out and expired tokens are AUTH_REQUIRED", async () => {
    expect((await api.call("GET", "/me")).status).toBe(401);
    expect((await api.call("GET", "/me", { token: "x".repeat(43) })).status).toBe(401);
    expect((await api.call("GET", "/me", { headers: { authorization: "Basic abc" } })).status).toBe(401);

    const out = await api.signIn(ACTOR.support);
    expect((await api.call("DELETE", "/auth/session", { token: out })).status).toBe(204);
    expect((await api.call("GET", "/me", { token: out })).body.error?.code).toBe("AUTH_REQUIRED");

    const old = await api.signIn(ACTOR.support);
    await db.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE revoked_at IS NULL");
    expect((await api.call("GET", "/me", { token: old })).body.error?.code).toBe("AUTH_REQUIRED");
  });

  it("a user with two memberships switches context, and only to their own", async () => {
    // One person who works at Harbor Cellars and also dispatches for the platform.
    const userId = "e0000000-0000-4000-8000-0000000000a1";
    const harbor = "a1f2c3d4-0000-4000-8000-000000000001";
    await db.query("INSERT INTO users (id, display_name) VALUES ($1, 'Two Hats')", [userId]);
    await db.query(
      `INSERT INTO memberships (id, user_id, organization_id, role, created_at) VALUES
         ('f0000000-0000-4000-8000-0000000000a1', $1, $2, 'PARTNER_STAFF', now() - interval '1 minute'),
         ('f0000000-0000-4000-8000-0000000000a2', $1, NULL, 'DISPATCHER', now())`,
      [userId, harbor]
    );
    const token = await api.signIn(userId);
    const list = await api.call("GET", "/me/memberships", { token });
    expect(list.body.data.map((m: { role: string }) => m.role)).toEqual(["PARTNER_STAFF", "DISPATCHER"]);
    expect((await api.call("GET", "/me", { token })).body.data.actor).toMatchObject({
      role: "PARTNER_STAFF",
      organizationId: harbor,
    });
    expect((await api.call("GET", "/partner/catalog", { token })).status).toBe(200);

    const switched = await api.call("POST", "/session/switch-context", {
      token,
      // Uppercase hex is the same uuid.
      body: { membershipId: "F0000000-0000-4000-8000-0000000000A2" },
    });
    expect(Me.parse(switched.body.data).actor).toMatchObject({ role: "DISPATCHER", organizationId: null });
    // The next request acts in the new context: a dispatcher has no catalog rights.
    expect((await api.call("GET", "/partner/catalog", { token })).body.error?.code).toBe("FORBIDDEN_SCOPE");

    const someoneElses = await api.call("POST", "/session/switch-context", {
      token,
      body: {
        membershipId: (await db.query("SELECT id FROM memberships WHERE user_id = $1", [ACTOR.orgAdmin]))
          .rows[0]!.id,
      },
    });
    expect(someoneElses.body.error?.code).toBe("FORBIDDEN_SCOPE");
    expect((await api.call("GET", "/me", { token })).body.data.actor.role).toBe("DISPATCHER");

    const bad = await api.call("POST", "/session/switch-context", { token, body: { membershipId: "nope" } });
    expect(bad.body.error?.code).toBe("VALIDATION_FAILED");
  });

  it("signing in can name the membership to start in, but not someone else's", async () => {
    const own = await api.call("POST", "/auth/session", {
      body: {
        provider: "dev",
        userId: "e0000000-0000-4000-8000-0000000000a1",
        membershipId: "f0000000-0000-4000-8000-0000000000a2",
      },
    });
    expect(own.body.data.me.actor.role).toBe("DISPATCHER");
    const other = await api.call("POST", "/auth/session", {
      body: {
        provider: "dev",
        userId: ACTOR.customerA,
        membershipId: "f0000000-0000-4000-8000-0000000000a2",
      },
    });
    expect(other.body.error?.code).toBe("FORBIDDEN_SCOPE");
  });
});

describe("sign-in methods and browser origins", () => {
  it("lists the demo accounts the development provider can sign in, before anyone is signed in", async () => {
    const r = await api.call("GET", "/auth/methods");
    expect(r.status).toBe(200);
    const [dev, ...rest] = SignInMethod.array().parse(r.body.data);
    expect(rest).toEqual([]);
    // Every seeded actor, plus any user an earlier test here added.
    expect(dev!.accounts.map((a) => a.userId)).toEqual(expect.arrayContaining(ACTORS.map((a) => a.id)));
    expect(dev!.accounts.find((a) => a.userId === ACTOR.customerA)?.role).toBe("CUSTOMER");
  });

  it("offers nothing when no provider is configured", async () => {
    const { app, base } = await startApi(db, { authProvider: "none" });
    const r = await client(base).call("GET", "/auth/methods");
    expect(r.body.data).toEqual([]);
    expect(app).toBeDefined();
  });

  it("answers a browser preflight only from a configured origin", async () => {
    const { base } = await startApi(db, { corsOrigins: ["http://localhost:3000"] });
    const preflight = (origin: string) =>
      fetch(`${base}/cart`, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,idempotency-key",
        },
      });
    const ok = await preflight("http://localhost:3000");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    expect(ok.headers.get("access-control-allow-headers")).toContain("idempotency-key");
    const other = await preflight("https://elsewhere.example");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    // Without CORS_ORIGINS, no browser on another origin gets an answer it may read.
    const plain = await fetch(`${(await startApi(db)).base}/auth/methods`, {
      headers: { origin: "http://localhost:3000" },
    });
    expect(plain.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("identity configuration", () => {
  const base = { DATABASE_URL: "postgres://x@localhost/y" };
  it("sign-in is off unless a provider is configured", () => {
    expect(loadConfig(base).authProvider).toBe("none");
  });
  it("refuses development sign-in and demo seeding in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", AUTH_PROVIDER: "dev" })).toThrow(/refused/);
    expect(() => loadConfig({ ...base, NODE_ENV: "production", SEED_DEMO: "1" })).toThrow(/refused/);
    expect(() => loadConfig({ ...base, NODE_ENV: "production", SIMULATION: "1" })).toThrow(/refused/);
    expect(loadConfig({ ...base, SIMULATION: "1" }).simulation).toBe(true);
    expect(() => loadConfig({ ...base, AUTH_PROVIDER: "google" })).toThrow(/dev or none/);
  });
  it("takes exact browser origins only", () => {
    expect(loadConfig(base).corsOrigins).toEqual([]);
    expect(
      loadConfig({ ...base, CORS_ORIGINS: "http://localhost:3000, http://localhost:8081" }).corsOrigins
    ).toEqual(["http://localhost:3000", "http://localhost:8081"]);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ ...base, CORS_ORIGINS: "http://localhost:3000/" })).toThrow(/CORS_ORIGINS/);
  });
});

describe("a public demo (ADR-030)", () => {
  it("asks for the demo access code before any demo account signs in", async () => {
    const gated = client((await startApi(db, { demoAccessCode: "panther-demo-2026" })).base);
    const methods = SignInMethod.array().parse((await gated.call("GET", "/auth/methods")).body.data);
    expect(methods[0]!.accessCodeRequired).toBe(true);
    const tries = [undefined, "", "panther-demo-2025", "panther-demo-20266"];
    for (const accessCode of tries) {
      const r = await gated.call("POST", "/auth/session", {
        body: {
          provider: "dev",
          userId: ACTOR.customerA,
          ...(accessCode === undefined ? {} : { accessCode }),
        },
      });
      expect(r.status, String(accessCode)).toBe(accessCode === "" ? 422 : 401);
    }
    // The same answer for a wrong code as for an unknown user.
    const unknown = await gated.call("POST", "/auth/session", {
      body: {
        provider: "dev",
        userId: "00000000-0000-4000-8000-000000000000",
        accessCode: "panther-demo-2026",
      },
    });
    const wrong = await gated.call("POST", "/auth/session", {
      body: { provider: "dev", userId: ACTOR.customerA, accessCode: "nope-nope-nope" },
    });
    const message = (r: { body: { error?: unknown } }) =>
      (r.body.error as { message?: string } | undefined)?.message;
    expect(message(wrong)).toBe(message(unknown));
    const ok = await gated.call("POST", "/auth/session", {
      body: { provider: "dev", userId: ACTOR.customerA, accessCode: "panther-demo-2026" },
    });
    expect(ok.status).toBe(201);
    // Without a code configured, nothing changes.
    expect(
      SignInMethod.array().parse((await api.call("GET", "/auth/methods")).body.data)[0]
    ).not.toHaveProperty("accessCodeRequired");
  });

  it("limits requests and sign-in attempts per address, and answers 429 with Retry-After", async () => {
    const limited = client((await startApi(db, { rateLimits: { perMinute: 8, signInPerMinute: 3 } })).base);
    const attempt = () =>
      limited.call("POST", "/auth/session", { body: { provider: "dev", userId: ACTOR.customerA } });
    expect((await attempt()).status).toBe(201);
    expect((await attempt()).status).toBe(201);
    expect((await attempt()).status).toBe(201);
    const refused = await attempt();
    expect(refused.status).toBe(429);
    expect(refused.body.error?.code).toBe("RATE_LIMITED");
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // Health checks never count, so a busy minute does not take the service out of rotation.
    for (let i = 0; i < 10; i++) expect((await limited.call("GET", "/health/live")).status).toBe(200);
    for (let i = 0; i < 4; i++) await limited.call("GET", "/auth/methods");
    expect((await limited.call("GET", "/auth/methods")).status).toBe(429);
  });

  it("counts every spelling of the sign-in path the router accepts", async () => {
    // Routing ignores case and a trailing slash; each of these reaches sign-in, so each must count.
    const limited = client((await startApi(db, { rateLimits: { perMinute: 0, signInPerMinute: 3 } })).base);
    const attempt = (path: string) =>
      limited.call("POST", path, { body: { provider: "dev", userId: ACTOR.customerA } });
    expect((await attempt("/auth/session/")).status).toBe(201);
    expect((await attempt("/Auth/Session")).status).toBe(201);
    expect((await attempt("/AUTH/SESSION/")).status).toBe(201);
    expect((await attempt("/auth/Session/")).status).toBe(429);
    expect((await attempt("/auth/session")).status).toBe(429);
  });
});

describe("deployment configuration", () => {
  const base = { DATABASE_URL: "postgres://x@localhost/y" };
  it("reads the demo access code, the rate limits and the proxy hops", () => {
    const c = loadConfig(base);
    expect(c.demoAccessCode).toBeNull();
    expect(c.rateLimits).toEqual({ perMinute: 1200, signInPerMinute: 20 });
    expect(c.trustProxy).toBe(0);
    const d = loadConfig({
      ...base,
      DEMO_ACCESS_CODE: " panther-demo-2026 ",
      RATE_LIMIT_PER_MINUTE: "0",
      SIGN_IN_LIMIT_PER_MINUTE: "5",
      TRUST_PROXY: "1",
    });
    expect(d).toMatchObject({
      demoAccessCode: "panther-demo-2026",
      rateLimits: { perMinute: 0, signInPerMinute: 5 },
      trustProxy: 1,
    });
    expect(() => loadConfig({ ...base, DEMO_ACCESS_CODE: "short" })).toThrow(/at least 8/);
    expect(() => loadConfig({ ...base, RATE_LIMIT_PER_MINUTE: "-1" })).toThrow(/whole number/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: "yes" })).toThrow(/whole number/);
  });
});
