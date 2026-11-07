export interface ApiConfig {
  databaseUrl: string;
  port: number;
  /** Sign-in provider behind AuthAdapter. Only "dev" exists until a real one is chosen (docs/19_M6_PLAN.md). */
  authProvider: "dev" | "none";
  /** Load the fictional demo world into an empty database on start. */
  seedDemo: boolean;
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
  if (env.NODE_ENV === "production" && (authProvider === "dev" || seedDemo)) {
    // The development sign-in lets anyone act as any seeded user; it must never face real people.
    throw new Error("AUTH_PROVIDER=dev and SEED_DEMO=1 are refused with NODE_ENV=production");
  }
  return { databaseUrl, port, authProvider, seedDemo };
}
