export interface ApiConfig {
  databaseUrl: string;
  port: number;
  /** Sign-in provider behind AuthAdapter. Only "dev" exists until a real one is chosen (docs/19_M6_PLAN.md). */
  authProvider: "dev" | "none";
  /** Load the fictional demo world into an empty database on start. */
  seedDemo: boolean;
  /** The development simulation's controls under /v1/sim (virtual clock, demo orders, faults, reset). */
  simulation: boolean;
  /** Browser origins allowed to call the API (CORS), e.g. the customer web app. None by default. */
  corsOrigins: string[];
  /** A shared code the development sign-in asks for, so a public demo is not open to anyone with its link (ADR-030). */
  demoAccessCode: string | null;
  /** Requests and sign-in attempts per client address per minute; 0 turns a limit off. */
  rateLimits: { perMinute: number; signInPerMinute: number };
  /** How many proxy hops to trust for the client address (Railway: 1). 0 trusts none. */
  trustProxy: number;
  /**
   * Where traces and metrics go (ADR-034): an OpenTelemetry collector's OTLP/HTTP base URL. Unset,
   * nothing leaves the process. Its credentials, if any, come from OTEL_EXPORTER_OTLP_HEADERS.
   */
  otlpEndpoint: string | null;
}

/** Reads configuration from the environment. Secrets come only from the environment (docs/03). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl)
    throw new Error("DATABASE_URL is required, for example postgres://user@localhost:5432/black_panther");
  const port = Number(env.PORT ?? 4200);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`PORT must be a port number, got ${env.PORT}`);
  const authProvider = env.AUTH_PROVIDER ?? "none";
  if (authProvider !== "dev" && authProvider !== "none")
    throw new Error(`AUTH_PROVIDER must be dev or none, got ${authProvider}`);
  const seedDemo = env.SEED_DEMO === "1";
  const simulation = env.SIMULATION === "1";
  if (env.NODE_ENV === "production" && (authProvider === "dev" || seedDemo || simulation)) {
    // The development sign-in lets anyone act as any seeded user, and the simulation can move the
    // clock or wipe the data; neither may ever face real people.
    throw new Error("AUTH_PROVIDER=dev, SEED_DEMO=1 and SIMULATION=1 are refused with NODE_ENV=production");
  }
  const corsOrigins = (env.CORS_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  for (const o of corsOrigins) {
    // Exact origins only: a wildcard would let any site act with a signed-in user's token.
    let ok = false;
    try {
      ok = new URL(o).origin === o;
    } catch {
      /* not a URL */
    }
    if (!ok) throw new Error(`CORS_ORIGINS holds origins like https://app.example.com, got ${o}`);
  }
  const demoAccessCode = env.DEMO_ACCESS_CODE?.trim() || null;
  if (demoAccessCode !== null && demoAccessCode.length < 8)
    throw new Error("DEMO_ACCESS_CODE must be at least 8 characters");
  const otlpEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || null;
  if (otlpEndpoint) {
    let ok = false;
    try {
      ok = ["https:", "http:"].includes(new URL(otlpEndpoint).protocol);
    } catch {
      /* not a URL */
    }
    if (!ok) throw new Error("OTEL_EXPORTER_OTLP_ENDPOINT must be an http(s) URL");
  }
  const count = (name: string, fallback: number) => {
    const raw = env[name];
    const n = raw === undefined || raw === "" ? fallback : Number(raw);
    if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got ${raw}`);
    return n;
  };
  return {
    databaseUrl,
    port,
    authProvider,
    seedDemo,
    simulation,
    corsOrigins,
    demoAccessCode,
    rateLimits: {
      perMinute: count("RATE_LIMIT_PER_MINUTE", 1200),
      signInPerMinute: count("SIGN_IN_LIMIT_PER_MINUTE", 20),
    },
    trustProxy: count("TRUST_PROXY", 0),
    otlpEndpoint,
  };
}
