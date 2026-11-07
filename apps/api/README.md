# api

The production API (M6, `docs/19_M6_PLAN.md`, ADR-026): a NestJS modular monolith on PostgreSQL. Slice M6.1 is the foundation; domain modules arrive from M6.2.

## Run it

```bash
docker compose -f infra/docker-compose.yml up -d          # PostgreSQL 16 on 127.0.0.1:5432
DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm dev:api
curl http://localhost:4200/v1/health/ready
```

It applies pending migrations on start. `PORT` defaults to 4200.

## Test it

`pnpm --filter @bp/api test` needs a PostgreSQL it can create databases on: `TEST_DATABASE_URL`, default `postgres://postgres@localhost:5432/postgres`. Each test file gets its own database, dropped afterwards. The tests fail, rather than skip, when PostgreSQL is not reachable.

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
