# M6 plan: the real backend

**Status:** M6 authorized by the product owner on 2026-11-07, after M5 acceptance (gate G5, `docs/18_DEMO_CHECKLIST.md`). This document is the plan; each slice below is its own reviewed PR. Decisions are in ADR-026 (`docs/15_ADRS.md`).

## Goal

Build `apps/api`, the production API from `docs/03_ARCHITECTURE.md`: a NestJS modular monolith on PostgreSQL that serves the `docs/06` resource matrix, with real persistence, sign-in, an outbox for durable events, and tenant isolation in every query. When M6 ends, every app can switch from the simulator to the API behind the same client interface, and the ten scenarios pass against both.

## What does not change

- **No real money, alcohol sales or identity checks.** Payment, wallet, age verification, maps, SMS and email, and the AI model stay behind adapters with simulated implementations. Each real provider is a separate gate (docs/14 M6: "real external providers remain separately gated").
- **The simulator stays.** `apps/simulator-api` remains the demo and test world. The API is a second backend, not a replacement, until the product owner decides otherwise.
- **The screens don't change for M6.** Apps keep talking to `CustomerApi` and the ops facades (ADR-015, ADR-017). M6 adds an HTTP client for the API behind those same interfaces.
- **Business rules are written once.** The pure rules in `@bp/domain` move into the API unchanged. Where a rule lives only in the mock engine (`packages/api-client/src/mock.ts`), it moves to `@bp/domain` first, so the simulator and the API can't drift.

## How we know it works: parity

The existing engine suites (`packages/api-client/src/*.test.ts`) and the ten scenarios (E2E-001 to E2E-010) already describe the product's behavior. M6 adds a harness that runs them through the same interface against three backends: the in-memory engine, the simulator, and the API on a real PostgreSQL. A slice is done when its domain's suites pass on all three. Differences are either fixed or recorded as an ADR.

## Slices

| Slice | Scope | Done when |
|---|---|---|
| **M5.5** (only if chosen) | The four product rules from `docs/IMPLEMENTATION_STATUS.md` §6a, built in the prototype first: event cancellation cascades with refunds; reschedules and added hours reach bookings; a portal for Event Company 1 and Coastal Sound DJ; a service booking flow that doesn't read as a delivery | Rules in `@bp/domain` with tests; screens updated in EN and ES; checklist rows added |
| **M6.1 Foundation** | `apps/api` NestJS skeleton; PostgreSQL schema and migrations; error envelope and codes from docs/06; idempotency keys; optimistic `version`; transactional outbox; audit log; structured request logs with correlation ids and no PII; health checks; local PostgreSQL in `infra/` and in CI | `pnpm test` runs API tests against a real PostgreSQL in CI; contract test against `contracts/openapi.yaml` |
| **M6.2 Identity and catalog** | The parity harness (it starts here, with the first domain the API serves); users, organizations, memberships and roles; sign-in behind an `AuthAdapter` (a development provider until a real one is chosen); context switch; catalog, search and availability; tenant isolation tests | Identity and catalog suites pass on all three backends; role-escalation matrix from `sim:security.test` passes on the API |
| **M6.3 Cart, checkout and orders** | Unified cart; partial checkout saga with reservation holds; simulated payment adapter; double-entry wallet ledger; order lifecycle; refunds | E2E-001 to E2E-003 and E2E-010 pass on the API; oversell and duplicate-commit tests |
| **M6.4 Fulfillment and booking** | Partner order flow, substitutions, dispatch and deliveries, professional bookings and double-booking guard | E2E-004 to E2E-006 pass on the API |
| **M6.5 Events, support and notifications** | Event workspace, revisions and conflicts, support tickets and credits, messaging, notifications; SSE stream with resume cursor fed by the outbox | E2E-007 to E2E-009 pass on the API; reconnect replays missed events |
| **M6.6 Apps on the API** | HTTP client for the API behind `CustomerApi` and the ops facades; apps choose a backend by configuration; real sign-in screens replace the demo actor switcher when on the API | All six apps' e2e suites pass against the API |
| **M6.7 Hardening** | STRIDE table (docs/12); OpenTelemetry traces and metrics export; rate limits; bounded retries and dead-letter queue; load smoke; backup and restore drill; preview environment per PR | Security suite and threat-model tests pass; preview deploy works (needs the hosting decision) |

M6.5 ships in three PRs, each with its own parity script: **M6.5a** event drafts, the event workspace (checklist, chat) and the events team's moves, including the cancellation cascade; **M6.5b** event revisions and conflicts; **M6.5c** support tickets and credits, the journal timeline, notifications, the SSE stream and the scheduled jobs (booking and substitution expiry). M6.5c is itself split in three: **M6.5c1** support tickets and credits; **M6.5c2** the outbox publisher, the SSE stream and the scheduled jobs; **M6.5c3** notifications (customer, provider, platform, with read state) and the event's journal timeline, with parity to the engine's feeds.

M6.6 ships in three PRs: **M6.6a** one HTTP client (`createRestApi`) that implements the whole `CustomerApi` and per-actor `OpsApi` over the API, signed in with the development provider, the few routes still missing (team, audit) and the simulation controls (virtual clock, demo order, fault injection, reset) as a development-only API module that production configuration refuses; the parity harness runs through that client instead of its own route table. **M6.6b** the customer apps (web and mobile) choose their backend by configuration and get a sign-in screen when on the API. **M6.6c** the partner, professional, admin and driver apps do the same, and every app's e2e suite runs against the API. M6.6c ships in two PRs (recorded 2026-12-04): **M6.6c1** the four operations apps choose their backend by configuration, sign in with their own people's accounts instead of the demo actor switcher, and an e2e suite on the API covers the whole order storyboard across the six apps plus sign-in in each; **M6.6c2** the remaining cross-app suites (accessibility, the M5 flows, QA regressions) also run against the API; the simulator suites stay for the simulator backend, and the scenario runner stays a simulator tool (ADR-029 §8).

M6.7 ships in three PRs (recorded 2026-12-04, after the product owner chose Railway without per-PR environments): **M6.7a** what the repository needs before anything is public: the demo access code on the development sign-in and on every sign-in screen, rate limits, the client address behind a proxy, and Railway config as code with a deploy guide (ADR-030); **M6.7b** the Railway staging itself (PostgreSQL, the API and the six apps in demo mode), checked end to end, with the links and the first week's real spend reported to the product owner; **M6.7c** the STRIDE table (docs/12), OpenTelemetry traces and metrics, bounded retries and a dead-letter queue for the outbox, a load smoke and a backup and restore drill on the staging database. The "preview environment per PR" in the table above is dropped for cost; PR checks stay in GitHub Actions. On 2026-12-15 the product owner asked for free hosting, so **M6.7b** moved to Vercel's free plan (six apps and the API as a function) with PostgreSQL on Supabase's free plan (ADR-032); Railway is deleted once the product owner agrees. On 2026-12-22 M6.7c was split in two, adapted to that hosting: **M6.7c1** the STRIDE table in docs/12 and bounded retries with a dead-letter queue where publishing can actually fail, the live feed's audience step (ADR-033); **M6.7c2** OpenTelemetry traces and metrics (including retries, dead letters and queue lag), a load smoke within the free plans' limits, and a backup and restore drill on the Supabase database. Later that day M6.7c2 was split again to keep each review small: **M6.7c2** OpenTelemetry traces and metrics and a metrics endpoint for platform roles (ADR-034); **M6.7c3** the load smoke and the backup and restore drill (ADR-035). Supabase's free plan keeps no restorable backups, so the drill proves that our own `pg_dump` restores completely; it runs on any PostgreSQL, and on the hosted database from a computer that can reach it.

`contracts/openapi.yaml` is a seed, not a complete API (docs/00). Each slice first expands it with its own resources, then builds them, and the contract test checks the API against it.

The AI layer keeps its deterministic stand-in through M6. Connecting a real model is its own gate, like payments.

## Decisions for the product owner

None blocks M6.1. Each is needed before the slice named.

| Decision | Needed before | Default if unanswered |
|---|---|---|
| The four product rules: build them in the prototype first (M5.5), or straight in the API | M6.4 | Prototype first |
| Sign-in provider (for example a managed auth service, or our own email and password) | M6.6 | Development provider only; real sign-in waits |
| Where previews and production run (cloud and managed PostgreSQL) | M6.7 | Decided 2026-12-04: Railway, staging only, no per-PR environments (ADR-030). Changed 2026-12-15 to free hosting: Vercel Hobby for the apps and the API, Supabase free for PostgreSQL (ADR-032) |
| Each real provider: payments, age verification, maps, SMS and email, AI model | Its own gate after M6 | Stays simulated |

Budgets, vendor contracts and legal requirements stay out of scope for engineering (docs/00). The plan records where a decision is needed and keeps the code behind adapters until it is made.

## Risks

- **Two engines drifting.** Mitigated by moving rules to `@bp/domain` and the three-backend parity harness.
- **The mock engine is one large file** (`mock.ts`, about 2,500 lines). The port goes domain by domain, and each slice moves only its own rules.
- **Real concurrency.** The simulator serializes commands per world; PostgreSQL won't. Reservation holds, the ledger and bookings use row locks or serializable transactions, with tests that race two requests.
- **Scope.** Every slice ends with the milestone report from docs/14 and waits for review before the next starts.
