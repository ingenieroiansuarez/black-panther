// Gives the API e2e run an empty database: drops and recreates the one DATABASE_URL names, through
// the server's postgres database. Run from apps/api, whose `pg` it borrows.
import { createRequire } from "node:module";

const pg = createRequire(`${process.cwd()}/`)("pg");
const url = new URL(process.env.DATABASE_URL);
const name = url.pathname.slice(1);
if (!/^bp_e2e\w*$/.test(name))
  throw new Error(`refusing to recreate ${name}: e2e databases are named bp_e2e…`);
url.pathname = "/postgres";
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();
