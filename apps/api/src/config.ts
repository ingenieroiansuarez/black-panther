export interface ApiConfig {
  databaseUrl: string;
  port: number;
}

/** Reads configuration from the environment. Secrets come only from the environment (docs/03). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl)
    throw new Error("DATABASE_URL is required, for example postgres://user@localhost:5432/black_panther");
  const port = Number(env.PORT ?? 4200);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`PORT must be a port number, got ${env.PORT}`);
  return { databaseUrl, port };
}
