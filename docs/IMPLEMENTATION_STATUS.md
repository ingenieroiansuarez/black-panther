# Implementation status

**Milestone:** M6 real backend, slice **M6.1**: foundation (`docs/19_M6_PLAN.md`).
**Gates:** G5 accepted on 2026-11-06 (`docs/18_DEMO_CHECKLIST.md`). M6 authorized on 2026-11-07; plan merged in PR #15. The four product rules from the M5 review were accepted as recommended on 2026-11-07 and are built in the prototype as M5.5 before M6.4.
**Date:** 2026-11-07. The M5 report (scope, QA pass, self-review) is in git history: `docs/IMPLEMENTATION_STATUS.md` at PR #14.

## 1. Scope

| Plan item (M6.1) | Status | Evidence |
|---|---|---|
| `apps/api` NestJS skeleton | Built. Routes under `/v1`, Express adapter, body limit 1 MB, no `x-powered-by` | `src/app.ts`; `http.test.ts` |
| PostgreSQL schema and migrations | `migrations/001_foundation.sql`; ordered runner, one transaction per file, advisory lock | `db/migrate.test.ts` (4 tests, including two concurrent migrators and a failing file) |
| Error envelope and codes | Every error is the docs/06 envelope with the correlation id. Unexpected errors are `INTERNAL_ERROR` (new code, EN and ES copy) and never carry internals | `http.test.ts` "malformed JSON…", "unknown route…" |
| Idempotency keys | Per (actor, key), in the command's transaction; domain refusals remembered after rolling back to a savepoint; transient failures not remembered; concurrent duplicates serialized | `platform/idempotency.test.ts` (8 tests) |
| Optimistic `version` | `assertVersionMatched` → `VERSION_CONFLICT` | `platform/concurrency.test.ts`, including two racing updates |
| Transactional outbox | Events in the change's transaction; a single publisher (advisory lock) assigns each a `position` in commit order, the cursor readers resume from; at-least-once | `platform/outbox.test.ts` (6 tests, including concurrent publishers and a transaction that commits late) |
| Audit log | Who, command, outcome, correlation id; no arguments | `platform/audit.test.ts` |
| Logs and correlation ids | One JSON line per request: method, path, status, duration; caller ids kept only if safe; set before the body parser, so rejected bodies are logged too. Errors from idle database connections are logged, not fatal | `http.test.ts` "logs one JSON line…" checks no query, header or token reaches the log |
| Health checks | `/v1/health/live`, `/v1/health/ready` (503 envelope when the database is down) | `http.test.ts`; added to `contracts/openapi.yaml` with a `HealthStatus` schema and parity test |
| PostgreSQL locally and in CI | `infra/docker-compose.yml`; a `postgres:16` service in the CI checks job | `.github/workflows/ci.yml` |

Moved in the plan: the parity harness starts in M6.2, with the first domain the API serves (an empty harness would test nothing). OpenTelemetry export moves to M6.7; M6.1 has correlation ids and request logs.

## 2. Decisions

- ADR-026 holds. Additions recorded here and in `apps/api/README.md`:
  - **No decorator metadata.** Providers are injected with explicit `@Inject(Token)`, so the API runs on `tsx` and Vitest (esbuild) like the rest of the monorepo, with no separate compiler. Workspace packages stay TypeScript source (ADR-009).
  - **`INTERNAL_ERROR`** joins the docs/06 codes for unexpected failures, with status 500 and translated copy.
  - **Plain `pg` and SQL migrations**, no ORM. Queries stay visible and reviewable; an ORM can be added per module later without changing the tables.
- `multer` (pulled in by `@nestjs/platform-express`) is pinned to ≥ 2.5.0 through `pnpm.overrides` to clear GHSA-q7qp-rjg7-q26m. The API accepts no uploads.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16.15)

| Command | Result |
|---|---|
| `pnpm format:check` | Pass |
| `pnpm lint` | Pass, 18 tasks |
| `pnpm typecheck` | Pass, 18 tasks |
| `pnpm test` | Pass. `@bp/api` 32 tests in 6 files against a real PostgreSQL; every other package unchanged and passing |
| `pnpm test:contract` | Pass (contracts 8, simulator contract 2) |
| `pnpm test:security` | Pass, 16 |
| `pnpm audit:deps` | Pass after the `multer` override |
| `pnpm --filter @bp/api start` with `DATABASE_URL` | Applies `001_foundation.sql`, listens; `GET /v1/health/ready` → 200 `{"data":{"status":"UP","checks":{"database":"UP"}}}`; unknown route → 404 envelope |

## 4. Demo

Nothing changes in the apps: they keep using the simulator until M6.6. To see the API:

```bash
docker compose -f infra/docker-compose.yml up -d
DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm dev:api
curl -i http://localhost:4200/v1/health/ready
```

## 5. Known gaps

- No domain endpoints yet; identity and catalog are M6.2.
- No authentication yet: the only routes are health probes. `AuthAdapter` arrives in M6.2, before any domain route.
- The outbox has no publisher yet; SSE fed by the outbox is M6.5.
- `pnpm test` now needs a PostgreSQL (`TEST_DATABASE_URL`) for `@bp/api`. Without one, those tests fail rather than skip.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.1).
2. Next slices, in order: M6.2 identity and catalog (with the parity harness), then M5.5 (the four product rules in the prototype), then M6.3.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
