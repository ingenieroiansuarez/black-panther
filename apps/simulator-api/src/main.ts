/* Entry point: `pnpm --filter @bp/simulator-api start`. Dev/test only (docs/10). */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createSimServer } from "./server";

if (process.env.NODE_ENV === "production") {
  console.error("simulator-api is a development and test tool and never runs in production.");
  process.exit(1);
}

const port = Number(process.env.PORT ?? 4000);
const dbPath = process.env.SIM_DB ?? ".data/simulator.sqlite";
if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });

const { server } = createSimServer({ dbPath });
server.listen(port, () => console.log(`simulator-api listening on http://localhost:${port} (db: ${dbPath})`));
