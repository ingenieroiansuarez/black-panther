# infra

## Local PostgreSQL

For development, `docker-compose.yml` runs the PostgreSQL that `apps/api` and its tests use:

```bash
docker compose -f infra/docker-compose.yml up -d
```

It listens on 127.0.0.1:5432 with trust authentication, so it must never be exposed beyond the developer machine.

## Vercel demo (ADR-032)

The public demo runs for free: seven Vercel projects on the Hobby plan, all built from this repository's `main` branch, and PostgreSQL on a Supabase free project. Each project's **Root Directory** is its app, and the app's `vercel.json` holds the rest (build command, output, which builds to skip).

| Vercel project              | Root directory           | Serves                                                   |
| --------------------------- | ------------------------ | -------------------------------------------------------- |
| black-panther-api           | `apps/api`               | The API as one function. Health check `/v1/health/ready` |
| black-panther-customer      | `apps/customer-web`      | Customer web (Next.js)                                   |
| black-panther-partners      | `apps/partners-web`      | Partner portal                                           |
| black-panther-professionals | `apps/professionals-web` | Professional portal                                      |
| black-panther-admin         | `apps/admin-web`         | Control Center                                           |
| black-panther-app           | `apps/customer-mobile`   | Customer app, Expo web build                             |
| black-panther-driver        | `apps/driver-mobile`     | Driver app, Expo web build                               |

Each project answers at `https://<project>.vercel.app`. Builds run only for production deployments that change the app, `packages/` or the lockfile.

### The API

`node scripts/vercel-build.mjs` (from `apps/api`) migrates the database and seeds the demo world when it is empty (production builds only), then bundles `src/vercel.ts` into `.vercel/output` (Build Output API): one Node.js 22 function for every path, at most 300 seconds per response. Variables (Production):

| Variable                                                              | Value                                                                                                                            |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                        | Supabase transaction pooler, port 6543, as role `bp_api` (`bp_api.<project ref>`)                                                |
| `DATABASE_URL_UNPOOLED`                                               | The same through the session pooler, port 5432: migrations hold a session lock                                                   |
| `NODE_ENV`, `AUTH_PROVIDER`, `SEED_DEMO`, `SIMULATION`, `TRUST_PROXY` | `staging`, `dev`, `1`, `1`, `1`, as on Railway below                                                                             |
| `DEMO_ACCESS_CODE`                                                    | The code people type to enter the demo; change it and redeploy to cut access                                                     |
| `CORS_ORIGINS`                                                        | The six app domains, e.g. `https://black-panther-customer.vercel.app,...`                                                        |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`           | Optional: a collector for traces and metrics (ADR-034). Unset on the demo; `GET /v1/admin/metrics` shows the numbers without one |

The role `bp_api` owns the schema `bp` (its `search_path`), so the API's tables stay out of the `public` schema that Supabase's Data API publishes. The Supabase pooler host is the one the project's **Connect** panel shows (`aws-2-us-east-1.pooler.supabase.com` for this project).

The four Next.js apps take `NEXT_PUBLIC_API_URL` and the two Expo apps `EXPO_PUBLIC_API_URL`, both `https://black-panther-api.vercel.app`, read at build time.

### What it costs

Nothing. Hobby never bills: past its monthly allowance (4 active CPU hours, 360 GB-hours of function memory, 1M calls, 100 GB transfer) the projects pause until the next month. Hobby is for non-commercial use; a commercial launch moves to a paid plan. Supabase pauses a free project after a week without use; restore it from the Supabase dashboard and the demo comes back with its data.

### Backups and the load smoke (ADR-035)

Supabase's free plan keeps no backups the project can restore, so back up the demo yourself, from a computer with PostgreSQL 17 client tools (`pg_dump --version`; it must be at least the server's version, which the drill prints) and a local PostgreSQL 17 or newer for the scratch restore (the drill refuses a scratch server older than its tools; `PG_BIN_DIR` picks the tools' folder if several versions are installed):

```sh
cd apps/api
DATABASE_URL_UNPOOLED='<session pooler URL, port 5432, from Vercel>' \
DRILL_SCRATCH_URL=postgres://postgres@localhost:5432/postgres \
pnpm backup:drill -- --dump ../../black-panther-$(date +%F).dump
```

It passes when every table, migrations included, has the same rows in the restored copy as in the snapshot it dumped. Keep the dump somewhere private, never in this repository or as a GitHub Actions artifact (the repository is public). To bring the demo back from it: `pg_restore --no-owner --no-privileges --clean --if-exists --dbname='<same URL>' black-panther-<date>.dump`.

The load smoke against the demo stays inside Hobby's allowance (at most 3,000 calls of 1,000,000 a month, 15 a second) and places no orders unless asked:

```sh
cd apps/api
DEMO_ACCESS_CODE='<the code>' pnpm load:smoke -- --base https://black-panther-api.vercel.app/v1
```

Each Vercel function instance has its own rate-limit count, and the first requests after a quiet spell start a cold instance, so expect a higher maximum on the first calls than locally.

## Railway staging (ADR-030, being replaced)

Railway hosted the demo before ADR-032; its services are deleted once the product owner agrees.

The public demo runs on Railway: one project, one `staging` environment, no copy per pull request. Pull requests keep their tests in GitHub Actions.

Each service is connected to this repository (branch `main`, root directory `/`, so the pnpm workspace installs) and points its **Config file path** at its file in `infra/railway/`. That file holds the build command, the start command, the health check and which paths trigger a deploy.

| Service           | Config                                 | Serves                                   |
| ----------------- | -------------------------------------- | ---------------------------------------- |
| Postgres          | Railway's PostgreSQL template          | The API's database                       |
| api               | `infra/railway/api.json`               | The API. Health check `/v1/health/ready` |
| customer-web      | `infra/railway/customer-web.json`      | Customer web (Next.js)                   |
| partners-web      | `infra/railway/partners-web.json`      | Partner portal                           |
| professionals-web | `infra/railway/professionals-web.json` | Professional portal                      |
| admin-web         | `infra/railway/admin-web.json`         | Control Center                           |
| customer-mobile   | `infra/railway/customer-mobile.json`   | Customer app, Expo web build             |
| driver-mobile     | `infra/railway/driver-mobile.json`     | Driver app, Expo web build               |

### Variables

The API (`api`):

| Variable                  | Value                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`            | `${{Postgres.DATABASE_URL}}` (a Railway reference, never pasted)                                           |
| `NODE_ENV`                | `staging`. `production` refuses the development sign-in and the simulation                                 |
| `AUTH_PROVIDER`           | `dev` until a sign-in vendor is chosen                                                                     |
| `SEED_DEMO`, `SIMULATION` | `1`: the fictional world and its controls                                                                  |
| `DEMO_ACCESS_CODE`        | A generated code, set only here. Share it with the people who should see the demo; change it to cut access |
| `TRUST_PROXY`             | `1` (Railway's edge proxy)                                                                                 |
| `CORS_ORIGINS`            | The six app domains, comma-separated, e.g. `https://customer-web-staging.up.railway.app,...`               |

Every app: `NEXT_PUBLIC_API_URL` (the four Next.js apps) or `EXPO_PUBLIC_API_URL` (the two Expo apps) set to the API's public domain. Both are read at build time, so changing them means a redeploy.

Railway sets `PORT`; every start command reads it (`next start` and `scripts/serve-dist.mjs` without a fixed port, the API through its config).

### What it costs

Railway bills usage (CPU, memory, egress) on top of the plan. Eight small services idle most of the time; the product owner reviews the real spend after the first week before anything is added.
