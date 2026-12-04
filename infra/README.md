# infra

## Local PostgreSQL

For development, `docker-compose.yml` runs the PostgreSQL that `apps/api` and its tests use:

```bash
docker compose -f infra/docker-compose.yml up -d
```

It listens on 127.0.0.1:5432 with trust authentication, so it must never be exposed beyond the developer machine.

## Railway staging (ADR-030)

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
