/* global process, console */
// Builds the API for Vercel (ADR-032) with the Build Output API: one Node.js function serving every
// path. Production builds first migrate and, with SEED_DEMO=1, seed the database (src/db/setup-cli.ts),
// so the functions never migrate on start. Run from apps/api: `node scripts/vercel-build.mjs`.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const out = ".vercel/output";
const fn = `${out}/functions/index.func`;

if (process.env.VERCEL_ENV === "production" || process.env.SETUP_DATABASE === "1") {
  execFileSync("pnpm", ["exec", "tsx", "src/db/setup-cli.ts"], { stdio: "inherit" });
} else {
  console.log("Not a production build: the database is left as it is.");
}

rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });

await build({
  entryPoints: ["src/vercel.ts"],
  outfile: `${fn}/index.js`,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: false,
  logLevel: "warning",
  // Nest loads these only when an app uses them (microservices, websockets, validation pipes); the
  // API uses none, and pg-native is pg's optional native driver.
  external: [
    "@nestjs/microservices",
    "@nestjs/microservices/microservices-module",
    "@nestjs/websockets",
    "@nestjs/websockets/socket-module",
    "@nestjs/platform-socket.io",
    "class-transformer",
    "class-transformer/storage",
    "class-validator",
    "@fastify/static",
    "@fastify/view",
    "pg-native",
  ],
  // migrate.ts resolves its folder from import.meta.url; the function never migrates, but the
  // module still has to load as CommonJS.
  define: { "import.meta.url": "__bp_import_meta_url" },
  banner: { js: 'const __bp_import_meta_url = require("node:url").pathToFileURL(__filename).href;' },
  // The handler is the module itself, as Vercel's Node.js launcher expects.
  footer: { js: "module.exports = module.exports.default;" },
});

writeFileSync(`${fn}/package.json`, JSON.stringify({ type: "commonjs" }));
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.js",
      launcherType: "Nodejs",
      // Express parses bodies itself; Vercel's helpers would read the body first.
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 300,
    },
    null,
    2
  )
);
writeFileSync(
  `${out}/config.json`,
  JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }, null, 2)
);
console.log(`Built ${fn}`);
