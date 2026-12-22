# Implementation status

**Milestone:** M6.7c2, traces and metrics through OpenTelemetry and a metrics endpoint for platform roles (`docs/19_M6_PLAN.md`, ADR-034). M6.7c3 (load smoke, backup and restore drill) follows.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30), M6.6c1 (PR #31), M6.6c2 (PR #32), M6.7a (PR #33), redesign D1 to D3 (PRs #34, #35, #37), M6.7b on Vercel and Supabase (PR #38, ADR-032), M6.7c1 (PR #39, ADR-033).
**Date:** 2026-12-22. Earlier reports are in git history: M6.7c1 at PR #39, M6.7a at PR #33, M6.6c2 at PR #32, M6.6c1 at PR #31, M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Request traces and metrics | Every request is one server span plus a count and a duration, named by route template and flow (checkout, booking, dispatch, AI, support, event, catalog, order, identity, stream) | `telemetry.test.ts` "names every request by its route template", "classifies routes into the flows" |
| No personal data | Ids, query strings, tokens and user ids sent in requests reach no span name, attribute or metric; unmatched routes share one name | `telemetry.test.ts` (same tests); fails if the concrete path is used |
| Live-feed metrics | Events handed to streams, commit-to-hand-off lag, retried rounds and dead letters (ADR-033) | `telemetry.test.ts` "counts live-feed retries, dead letters and the time from commit to hand-off" |
| Export over OTLP | With `OTEL_EXPORTER_OTLP_ENDPOINT`, traces and metrics go to any OpenTelemetry collector; without it nothing leaves the process. The Vercel bundle flushes after each response | `telemetry.test.ts` "sends traces and metrics to the configured collector"; the built Vercel function sent `/v1/traces` and `/v1/metrics` to a local collector |
| `GET /v1/admin/metrics` | For audit.read roles: per-route calls, server errors, p50/p95 (this instance), live-feed counts, outbox backlog and oldest age, dead letters with the last ten | `telemetry.test.ts` "is for platform roles only", "matches the contract"; `OpsMetrics` in contracts and `openapi.yaml`, parity test |

## 2. Decisions

- **OpenTelemetry API, collector optional.** Any vendor can receive the data; which one (and its cost) is the product owner's call, so the demo has none and the metrics endpoint answers without it (ADR-034 §3, §4).
- **No admin screen yet.** The endpoint is ready for a panel in the admin portal; building one is operations work for later, not a control that would pretend to do more.
- **M6.7c split again.** The load smoke and the backup and restore drill move to M6.7c3 so each review stays small (docs/19).

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass |
| `pnpm test` | Pass, 500 tests across the workspace (api 200 against PostgreSQL, api-client 88, domain 55, simulator-api 30, ops-web 26, contracts 16 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `node scripts/vercel-build.mjs`, then the bundle with a local collector | Builds; a request to `/v1/health/live` answered 200 and the collector received `/v1/traces` and `/v1/metrics` |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | 42 of 42 passed in 2.8 minutes |

## 4. Demo

Sign in to the admin portal's API as the org admin, support or dispatch and call `GET /v1/admin/metrics` with the session token; or point `OTEL_EXPORTER_OTLP_ENDPOINT` at a local collector (for example the OpenTelemetry Collector or Jaeger's OTLP port) and watch spans named `GET /v1/orders/:id` arrive.

## 5. Known gaps

- Counts in the metrics endpoint are per API instance; on Vercel each function instance counts alone. A collector aggregates across instances.
- No collector or alert thresholds yet (production SLO planning, docs/12).
- Spans are per request; database calls inside a request are not separate child spans yet.
- Rate-limit counts are per API instance; a shared store before real users.
- The access code is one shared secret; real sign-in replaces it, and the vendor is still to be chosen.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.7c2).
2. M6.7c3: a load smoke within the free plans' limits and a backup and restore drill.
3. Decisions still ahead: which sign-in vendor; whether to send telemetry to a collector, and which.
