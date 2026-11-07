import { loadConfig } from "../config";
import { Database } from "./database";
import { migrate } from "./migrate";

const db = new Database(loadConfig().databaseUrl);
try {
  const applied = await migrate(db);
  console.log(JSON.stringify({ level: "info", msg: "migrations applied", applied }));
} finally {
  await db.close();
}
