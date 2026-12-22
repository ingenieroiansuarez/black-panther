# Implementation status

**Milestone:** M6.7c3, a paced load smoke and a backup and restore drill (`docs/19_M6_PLAN.md`, ADR-035). With it M6.7 (hardening) is complete.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30), M6.6c1 (PR #31), M6.6c2 (PR #32), M6.7a (PR #33), redesign D1 to D3 (PRs #34, #35, #37), M6.7b on Vercel and Supabase (PR #38, ADR-032), M6.7c1 (PR #39, ADR-033), M6.7c2 (PR #40, ADR-034).
**Date:** 2026-12-22. Earlier reports are in git history: M6.7c2 at PR #40, M6.7c1 at PR #39, M6.7a at PR #33, M6.6c2 at PR #32, M6.6c1 at PR #31, M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Load smoke | `pnpm --filter @bp/api load:smoke`: shoppers browse (catalog list, item, search, cart) while one buyer checks out with the simulated card; per-step p50, p95 and maximum, error rate and 429s; exits 1 past the budget (1% errors, p95 1.5 s) | `ops/load-smoke.test.ts` "browses and checks out with no errors inside the budget" |
| Within the free plans | Paced (15 a second, under 1200 a minute per address) and capped (3,000 requests); no orders against another host unless asked; the buyer stops if the cart already holds its item; each request times out after 10 s; access code from the environment | `ops/load-smoke.test.ts` "paces requests so one address stays under the API's rate limit", "fails when the API refuses it, and stops at the request cap", "asks for the access code like the apps do", "never buys or removes what a person left in the cart", "cancels a request that stalls" |
| Backup and restore drill | `pnpm --filter @bp/api backup:drill`: `pg_dump` of the API's schema at one snapshot, restored into a scratch database, every table's rows and the migrations compared, scratch database dropped; `--dump` keeps the backup | `ops/backup-drill.test.ts` "restores a dump into an empty database", "backs up the API's own schema, as on the hosted database (schema bp)" |
| Consistent under writes | Dump and counts share one repeatable-read snapshot, so writes during the drill never make it fail | `ops/backup-drill.test.ts` "dumps and counts one snapshot"; fails when `--snapshot` is removed |
| Detects a bad restore | A restored copy missing rows fails the drill and names the table | `ops/backup-drill.test.ts` "fails when the restored copy is missing rows"; "refuses, before touching anything, tools newer than the scratch server" |
| STRIDE table | Two rows added: losing the hosted database, slow or failing under ordinary traffic | `docs/12_SECURITY.md` |

## 2. Decisions

- **Backups are ours.** Supabase's free plan keeps no restorable backups, so the drill proves our own `pg_dump` restores completely (ADR-035 §3).
- **Not scheduled in GitHub Actions.** The repository is public, so a dump must never be an Actions artifact. Where backups live and how often, or a paid plan with daily backups, is the product owner's call (ADR-035 §5).
- **The demo runs are the product owner's.** This container cannot reach `*.vercel.app` or the Supabase pooler, and the database password lives only in Vercel. `infra/README.md` gives the two commands to run from a computer that can.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass |
| `pnpm test` | Pass, 519 tests across the workspace (api 213 against PostgreSQL, api-client 88, domain 55, simulator-api 30, ops-web 26, design-tokens 26 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm load:smoke --base http://localhost:4290/v1` against `tsx src/main.ts` (demo seed, default rate limits) | Pass: 60 s, 905 requests, 0 errors, 0 rate-limited, p95 6.8 ms, 5 orders; checkout confirm p95 20.9 ms |
| `pnpm backup:drill --dump /tmp/bp-smoke.dump` on that database | Pass: 31 tables, 124 rows, 11 migrations, no mismatches; dump 97 KB in 131 ms, restore 236 ms |

The API e2e suite was not run again: nothing the API serves changed, only two operator commands were added.

## 4. Demo

From `apps/api`, with the local API running: `pnpm load:smoke -- --base http://localhost:4200/v1 --seconds 20`. For the drill: `DATABASE_URL=<local> DRILL_SCRATCH_URL=postgres://postgres@localhost:5432/postgres pnpm backup:drill`. For the hosted demo, see `infra/README.md` "Backups and the load smoke".

## 5. Known gaps

- No load smoke or drill has run against the hosted demo yet (needs a computer that can reach it, with PostgreSQL 17 client tools for the drill).
- No scheduled backups; the free plan has none of its own.
- The smoke is not a capacity test; SLOs and alert thresholds wait for production planning (docs/12).
- Rate-limit and metrics counts are per API instance on Vercel.
- The access code is one shared secret; real sign-in replaces it, and the vendor is still to be chosen.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.7c3). M6.7 is then complete.
2. Optional, by the product owner: run the two demo commands in `infra/README.md` and keep the dump somewhere private.
3. Decisions still ahead: which sign-in vendor; where backups are kept; whether to send telemetry to a collector, and which.
