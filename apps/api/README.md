# api

The production API (M6, `docs/19_M6_PLAN.md`, ADR-026): a NestJS modular monolith on PostgreSQL. Slices so far: M6.1 foundation, M6.2 identity and catalog, M6.3 cart, checkout and orders, M6.4a fulfillment (store, professional, dispatch, driver).

## Run it

```bash
docker compose -f infra/docker-compose.yml up -d          # PostgreSQL 16 on 127.0.0.1:5432
DATABASE_URL=postgres://postgres@localhost:5432/postgres AUTH_PROVIDER=dev SEED_DEMO=1 SIMULATION=1 pnpm dev:api
curl http://localhost:4200/v1/health/ready
curl -X POST http://localhost:4200/v1/auth/session -H 'content-type: application/json' \
  -d '{"provider":"dev","userId":"e0000000-0000-4000-8000-000000000002"}'   # Partner Store 1
```

It applies pending migrations on start. Settings:

| Variable                      | Default  | Meaning                                                                                                                                                                                                                        |
| ----------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                | required | PostgreSQL connection string                                                                                                                                                                                                   |
| `PORT`                        | 4200     | HTTP port                                                                                                                                                                                                                      |
| `AUTH_PROVIDER`               | `none`   | `dev` lets anyone sign in as a seeded user by id, with no secret. Refused with `NODE_ENV=production`                                                                                                                           |
| `SEED_DEMO`                   | off      | `1` loads the fictional demo world (the simulator's providers, actors and catalog) into an empty database. Refused with `NODE_ENV=production`                                                                                  |
| `SIMULATION`                  | off      | `1` mounts the development simulation under `/v1/sim` (virtual clock, demo orders, faults, reset), for roles with `sim.control`. Refused with `NODE_ENV=production`                                                            |
| `CORS_ORIGINS`                | none     | Comma-separated exact browser origins allowed to call the API, e.g. `http://localhost:3000,http://localhost:8081` for the customer web and mobile apps (ADR-029)                                                               |
| `DEMO_ACCESS_CODE`            | none     | A shared code (8 characters or more) the development sign-in asks for, so a public demo is not open to anyone with its link (ADR-030). Set it only as a hosting secret                                                         |
| `RATE_LIMIT_PER_MINUTE`       | 1200     | Requests per client address per minute, health checks excepted; 0 turns it off                                                                                                                                                 |
| `SIGN_IN_LIMIT_PER_MINUTE`    | 20       | Sign-in attempts per client address per minute; 0 turns it off                                                                                                                                                                 |
| `TRUST_PROXY`                 | 0        | Proxy hops to trust for the client address. Behind Railway's proxy: `1`                                                                                                                                                        |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | none     | Base URL of an OpenTelemetry collector (OTLP/HTTP); traces go to `/v1/traces`, metrics to `/v1/metrics`. Unset, nothing leaves the process. Credentials in `OTEL_EXPORTER_OTLP_HEADERS`; name in `OTEL_SERVICE_NAME` (ADR-034) |

## The customer apps on it

```bash
DATABASE_URL=postgres://postgres@localhost:5432/postgres AUTH_PROVIDER=dev SEED_DEMO=1 SIMULATION=1 \
  CORS_ORIGINS=http://localhost:3000,http://localhost:8081 pnpm dev:api
pnpm --filter @bp/customer-web dev        # open http://localhost:3000/?api=http://localhost:4200
```

The app shows a sign-in screen with the demo customer account, then reads and writes everything through the API, with live updates from `/v1/events/stream`. `?api=off` goes back to the in-app world (ADR-029). `pnpm --filter @bp/e2e-cross-app test:e2e:api` runs the customer e2e suite against the API (it recreates the `bp_e2e` database).

## Modules

| Module   | Routes (`/v1`)                                                                                                                                                                                    | Notes                                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity | `POST`/`DELETE /auth/session`, `GET /me`, `GET /me/memberships`, `POST /session/switch-context`                                                                                                   | Users hold memberships (role plus organization or platform). A session is a bearer token stored only as a SHA-256 hash, 12 h, revocable, with one active membership. The caller becomes the `Actor` that `@bp/domain` authorizes against |
| Catalog  | `GET /providers`, `GET /catalog/items[/{id}]`, `GET /catalog/search`, `GET /availability` (public); `GET /partner/catalog`, `PATCH /partner/catalog/{itemId}`, `GET /admin/directory` (signed in) | Listing changes use `planListingUpdate` from `@bp/domain`, `If-Match` for the version, and commit with an audit row and a `catalog.listing_updated` outbox event; refusals are audited too                                               |

| Commerce | `GET /cart`, `POST /cart/lines`, `PATCH`/`DELETE /cart/lines/{lineId}`, `GET`/`POST /addresses`, `POST /checkout/sessions`, `GET /checkout/sessions/{id}`, `POST /checkout/sessions/{id}/issues/{lineId}`, `/confirm`, `/cancel`, `GET /orders[/{id}]`, `GET /orders/{id}/bookings`, `POST /orders/{id}/cancel-requests`, `GET /wallet` (customers); `GET /partner/orders`, `POST /partner/orders/{id}/cancellation` (providers) | Cart rules, checkout states and order transitions from `@bp/domain`. Creating and confirming a checkout need an `Idempotency-Key`. Confirming locks the session, the cart and the stock rows (in id order), takes the simulated payment through `PaymentAdapter`, and creates the orders and bookings in one transaction. Money is a double-entry ledger (`ledger_postings` must sum to zero per transaction, checked at commit) |

| Fulfillment | `POST /partner/orders/{id}/accept`, `/reject`, `/preparing`, `/ready`; `GET /partner/inventory`, `PATCH /partner/inventory/{itemId}`; `GET /partner/bookings`, `POST /partner/bookings/{id}/accept`, `/decline`, `/{step}` (check-in, start, complete); `GET /deliveries`, `GET /dispatch/drivers`, `POST /deliveries/{id}/offers`; `GET /driver/status`, `PUT /driver/availability`, `POST /deliveries/{id}/offer/{answer}`, `/pickup`, `/complete`, `/exception`, `/returned`, `/{step}` (arrive-pickup, depart, arrive-dropoff, return) | Order, booking and delivery machines and the role matrix from `@bp/domain`; the order follows its bookings through `orderPathForBookings`, shared with the simulator. `If-Match` carries the version (required for stock counts). Commands lock the order first, then its booking or delivery. An order that ends unfulfilled is refunded through the ledger. Stock versions bump on every change (a database trigger), so a stale count is refused |

## Parity harness

`src/parity/` runs one script against the in-memory engine, the simulator and this API through a common interface, and requires identical answers (data or error code). Since M6.6a the API backend is the apps' own REST client (`createRestApi` in `@bp/api-client`), and `client-parity.test.ts` covers the rest of the client surface and the simulation controls. Each slice adds its domain's methods to `backends.ts` and its own script: `parity.test.ts` (identity and catalog), `commerce-parity.test.ts` (cart to refund) and `fulfillment-parity.test.ts` (store, dispatch, driver and professional). Ids the backends create differently are compared by order of appearance, and times are left out.

## Test it

`pnpm --filter @bp/api test` needs a PostgreSQL it can create databases on: `TEST_DATABASE_URL`, default `postgres://postgres@localhost:5432/postgres`. Each test file gets its own database, dropped afterwards. The tests fail, rather than skip, when PostgreSQL is not reachable.

## Load smoke and backup drill (ADR-035)

`pnpm --filter @bp/api load:smoke -- --base http://localhost:4200/v1` runs a paced load smoke against a running API: five shoppers browse while one buyer places five orders with the simulated card, for 60 seconds at 15 requests a second, at most 3,000 requests. It prints each step's p50, p95 and maximum and exits 1 past the budget (1% errors, p95 1.5 s). Flags: `--browsers`, `--seconds`, `--rate` (0 turns pacing off), `--checkouts`, `--max-requests`, `--p95-ms`. The access code, when the API asks for one, comes from `DEMO_ACCESS_CODE`. Against another host the buyer places no orders unless `--checkouts` is given.

`DATABASE_URL_UNPOOLED=... DRILL_SCRATCH_URL=postgres://postgres@localhost:5432/postgres pnpm --filter @bp/api backup:drill -- --dump ./black-panther.dump` dumps the API's schema at one snapshot, restores it into a scratch database on `DRILL_SCRATCH_URL`, compares every table's row count and drops the scratch database. `--dump` keeps the dump as the backup. It needs `pg_dump` and `pg_restore` at least as new as the server, and a session connection (not a transaction pooler).

## What the foundation gives every module

| Piece        | Where                                          | Rule                                                                                                                                                                                       |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migrations   | `migrations/NNN_name.sql`, `src/db/migrate.ts` | Applied in order, each in its own transaction, under an advisory lock                                                                                                                      |
| Transactions | `Database.tx`                                  | Modules write through a transaction client, never the pool                                                                                                                                 |
| Errors       | `src/http/errors.ts`, `error-filter.ts`        | Every error is a docs/06 envelope with the correlation id; unexpected errors become `INTERNAL_ERROR` with no internals                                                                     |
| Idempotency  | `src/platform/idempotency.ts`                  | One answer per (actor, key); same key with a different request is `IDEMPOTENCY_CONFLICT`; domain refusals are remembered, transient failures are not                                       |
| Concurrency  | `src/platform/concurrency.ts`                  | `UPDATE … WHERE version = $n`; no row matched is `VERSION_CONFLICT`                                                                                                                        |
| Outbox       | `src/platform/outbox.ts`                       | Events written in the change's transaction; one publisher at a time gives each a `position` in commit order, so a reader resuming from its cursor never skips a late commit; at least once |
| Audit        | `src/platform/audit.ts`                        | Who, what, outcome and correlation id; never arguments                                                                                                                                     |
| Logs         | `src/platform/logger.ts`, `request-context.ts` | One JSON line per request: method, path, status, duration; no query, headers or body                                                                                                       |
