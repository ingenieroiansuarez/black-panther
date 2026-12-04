# Implementation status

**Milestone:** M6.7a, the repository ready for a public demo on Railway (`docs/19_M6_PLAN.md`, ADR-030). Nothing is deployed by this PR; M6.7b creates the Railway staging.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30), M6.6c1 (PR #31), M6.6c2 (PR #32). Hosting decided 2026-12-04: Railway, staging only, no per-PR environments.
**Date:** 2026-12-04. Earlier reports are in git history: M6.6c2 at PR #32, M6.6c1 at PR #31, M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Demo access code | `DEMO_ACCESS_CODE` makes the development sign-in refuse without the code (constant-time check, same `AUTH_REQUIRED` as any failed sign-in); `GET /v1/auth/methods` says `accessCodeRequired`; shorter than 8 characters refuses to start | `identity.test.ts` "a public demo (ADR-030)" |
| The code on every sign-in screen | Customer web and mobile, partner, professional, admin and driver apps ask for the code when the API wants it, say when it is missing or wrong, and keep it beside the session for the simulation console | `api-specs/access-code-api.spec.ts` (6, one per app) |
| Rate limits | Per address per minute: all requests (default 1200) and sign-in attempts (default 20); `429 RATE_LIMITED` with `Retry-After`; health checks and preflights never count | `identity.test.ts`; `contracts/openapi.yaml` `RateLimited` |
| Client address behind a proxy | `TRUST_PROXY=1` on Railway, so the limits count people, not the proxy | `identity.test.ts` "deployment configuration" |
| Railway config as code | Build, start, health check and deploy paths for the API and the six apps in `infra/railway/`; deploy guide with every variable in `infra/README.md` | Checked on Railway in M6.7b |
| Plan | M6.7 split in three (a repository, b Railway staging, c STRIDE, traces, retries, load, backups); per-PR previews dropped for cost | docs/19, ADR-030 |

## 2. Decisions

- **The staging demo keeps the simulation, behind a code.** There is no real sign-in vendor yet and the demo exists to show the flows; the code keeps strangers out. The staging API sets `NODE_ENV=staging`; `production` still refuses the simulation (ADR-030 §2, §3).
- **`tsx` is a runtime dependency of the API.** The API runs from TypeScript source everywhere; its build step on Railway is the type check.
- **The API e2e suite turns the rate limits off.** All its browsers sign in from one address many times a minute; the first run with the limits on was refused after 20 sign-ins, as designed. The limits are tested in `apps/api`.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass |
| `pnpm test` | Pass, 475 tests across the workspace (api 180 against PostgreSQL, api-client 87, domain 55, simulator-api 30, ops-web 26 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | 41 of 42 passed in 2.9 minutes; the one failure was the new access-code test expecting exactly two sign-ins where the partner app's simulation console signs in more people with the same code. Fixed the expectation and re-ran that file: 6 of 6 pass |
| Simulator e2e suites | Not re-run: the sign-in screens are shown only on the API; CI runs them |

## 4. Demo

Locally: start the API with `DEMO_ACCESS_CODE=any-8-or-more AUTH_PROVIDER=dev SEED_DEMO=1 SIMULATION=1` and `CORS_ORIGINS` (see `apps/api/README.md`), open any app with `?api=http://localhost:4200`: the sign-in screen asks for the code first. The hosted demo comes with M6.7b.

## 5. Known gaps

- Rate-limit counts are per API instance; a shared store comes with a second instance.
- The access code is one shared secret for everyone; changing it on Railway cuts access for all. Real sign-in replaces it.
- Real sign-in (Google, emailed code) waits for the vendor choice; the development provider, behind the access code, is the only one.
- On native mobile (not the web build) the session lasts while the app runs, and live updates are a refetch every 15 seconds.
- A sale does not tell other customers that availability changed (only a store's count does); their checkout still re-checks stock.
- Feeds scan up to the latest 1000 matching journal entries per read; fine for the prototype.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.7a).
2. M6.7b: create the Railway project (staging, no per-PR environments), set the variables from `infra/README.md`, check every app end to end, and send the links and the access code. Real spend is reviewed after the first week.
3. M6.7c: STRIDE table, OpenTelemetry, bounded retries and dead-letter queue, load smoke, backup and restore drill.
4. Decision still ahead: which sign-in vendor.
