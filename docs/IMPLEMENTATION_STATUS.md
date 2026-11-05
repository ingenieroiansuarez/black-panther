# Implementation status

**Milestone:** M4, synchronized simulator: a persistent multiuser `simulator-api` that every app can share.
**Gate requested:** G4 (shared world, replay parity and cross-app sync reviewed). M5 does not start until this gate is accepted.
**Date:** 2026-11-05. M0–M3 are merged (PRs #1–#4). The M3 report is in git history (`docs/IMPLEMENTATION_STATUS.md` at PR #4).

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md`)

"Implement persistent multiuser simulator-api with virtual clock, deterministic seed, event log/replay and scenarios E2E-001..010. Run two browser contexts with different actors and demonstrate synchronization. Fault injection and dedupe tests required."

| Requirement | Where | Evidence |
|---|---|---|
| Persistent | SQLite store: world snapshot, command log and idempotency records committed in one transaction | simulator-api "persists across restarts and replay from the seed reproduces the live state" |
| Multiuser, server-side authorization | `X-Demo-Actor` per request; engine authorizes every command (roles, org scope, versions) | simulator-api "serves the shared world… identity and tenant checks" (401, 403, 404, 422) |
| Virtual clock | per-world `wall` or `frozen` clock plus `/v1/sim/clock/advance` | restart test: booking expires after a 180-minute advance |
| Deterministic seed | `/v1/sim/reset {seed}`; ids and data derive from the seed | scenario test runs E2E-001 twice and gets the same `stateHash` |
| Event log and replay | command log replays from the seed at recorded times; `matchesLive` compares hashes | restart test (full and partial replay); every scenario; cross-app tests assert replay parity after UI runs |
| Event journal | `/v1/sim/events?cursor&limit`, needs `audit.read` | simulator-api "event journal is cursor-paged…" |
| Realtime to apps | SSE `change` to everyone, `domain` only to `audit.read` roles | simulator-api "streams change notices…"; cross-app e2e (no reloads) |
| Scenarios E2E-001..010 | `apps/simulator-api/src/scenarios.ts`, `/v1/sim/scenarios/{id}/run` | 7 PASSED with replay parity: 001, 002, 003, 005, 006, 008, 010. 3 PENDING (004, 007, 009), see Known gaps |
| Two browser contexts, different actors, sync | `tests/e2e` | 4 contexts (Customer A, Harbor partner, Dispatcher, Driver A) on 4 apps, one order to Delivered, every app updates live |
| Fault injection | `/v1/sim/faults` (Org Admin) | simulator-api timeout test; cross-app "injected timeout fails one app's request, changes nothing anywhere" |
| Dedupe | `Idempotency-Key` with request fingerprint, `409` on reuse, transient errors not stored | simulator-api dedupe test (incl. two concurrent confirms); SDK lost-response test; cross-app "lost checkout response… one order, not two" |
| Dev/test only | `main.ts` exits with `NODE_ENV=production`; CORS local origins only; `?sim=` accepts localhost only | main.ts; SDK `resolveSimUrl` test |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| simulator-api | `apps/simulator-api/src/{server,world,store,scenarios,main}.ts` | node `http` + `node:sqlite`, one `World` per simulation id, serialized commands, SSE (ADR-019) |
| RPC surface | `packages/api-client/src/rpc.ts` | method allowlists per facet, compile-time exhaustive against `MockApi`; `buildApi(transport)` |
| Engine | `packages/api-client/src/mock.ts` | `exportState()` for persistence and hashing |
| HTTP client | `packages/simulator-sdk` | `createHttpApi` (same `MockApi`), idempotency keys + one same-key retry, `subscribe` (SSE or polling), `resolveSimUrl` |
| App wiring | customer-web, customer-mobile, driver-mobile, `packages/ops-web` (partners, professionals, admin) | shared world when `?sim=` or build env is set; views refetch on change; console shows which world is active |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | `ops.sim.shared`, `ops.sim.local` |
| Cross-app e2e | `tests/e2e` (new workspace package) | starts simulator-api and 4 built apps |
| CI / scripts | `.github/workflows/ci.yml`, root `test:e2e`, `dev:sim`, `.gitignore .data/` | e2e job runs the cross-app suite too |
| Docs | ADR-019, ADR-017 status, READMEs for simulator-api, simulator-sdk, tests/e2e | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm install` | pass |
| `pnpm format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm test` | 13/13 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 20, contracts 5, api-client 22, simulator-api 7, simulator-sdk 5, ops-web 7, customer-web 2, customer-mobile 8, driver-mobile 3 |
| `pnpm build` | 6/6 pass |
| `CI=1 pnpm test:e2e` | 54 passed: customer-web 32, customer-mobile 2, partners-web 8, professionals-web 4, admin-web 4, driver-mobile 1, **cross-app 3** |

## 4. Screenshots (`docs/screenshots/m4/`, from the cross-app run)

| Moment | File |
|---|---|
| Partner portal shows the order Customer A just placed in customer-web, no reload | `m4-partner-sees-customer-order.png` |
| Customer's open order page turns Accepted when the partner accepts | `m4-customer-sees-accepted.png` |
| Dispatcher offers the delivery to Driver A | `m4-dispatch-offered.png` |
| Driver A's phone receives the offer | `m4-driver-offer.png` |
| Customer and dispatch both show Delivered after the driver finishes | `m4-customer-delivered.png`, `m4-dispatch-delivered.png` |
| Lost checkout response retried: exactly one order | `m4-dedupe-one-order.png` |
| Injected timeout: honest error, empty cart | `m4-fault-timeout.png` |

## 5. Demo

```bash
pnpm install
pnpm dev:sim                                  # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web dev            # http://localhost:3000/?sim=http://localhost:4000
pnpm --filter @bp/partners-web dev            # http://localhost:3001/?sim=http://localhost:4000
pnpm --filter @bp/admin-web dev               # http://localhost:3003/dispatch?sim=http://localhost:4000
pnpm --filter @bp/driver-mobile start         # press w, then add ?sim=http://localhost:4000
```

Open the apps side by side. Place an order in customer-web, accept and prepare it in the Partner Portal, offer it to Driver A in Dispatch, and finish it in the driver app; every window updates on its own. The simulation console in each app says "Shared simulator: …" when it is on the shared world. `?sim=off` returns a tab to its in-app world.

Control API (Org Admin): `curl -X POST localhost:4000/v1/sim/scenarios/E2E-001/run -H 'x-demo-actor: e0000000-0000-4000-8000-000000000009'` (see `apps/simulator-api/README.md`).

## 6. Known gaps

- **Scenarios E2E-004, E2E-007, E2E-009 are PENDING**, reported as such by the runner. They need domains not built yet: substitution proposals, event workspace revisions, and support tickets.
- Scenarios run as server-level command scripts. UI assertions in two or more apps exist for E2E-001 and E2E-010 (cross-app suite); the others are covered in single-app suites from M2/M3, not yet across apps.
- The HTTP surface is an RPC bridge over `MockApi`, not the docs/06 REST resource matrix; no NestJS and no PostgreSQL (SQLite, single process). See ADR-019.
- Replay is by command count (`untilCommand`), not by snapshot id or event; faults take `kind` only, not `target/duration`.
- Demo actor headers stand in for sign-in; no identity provider.
- Apps keep their in-app world unless `?sim=` or a build-time URL is set, so per-app suites still run offline. The shared world is opt-in per tab.
- Driver and customer mobile are verified through their web exports only; no device or simulator runs (ADR-016).
- Carried over: partial screen inventory, open automated axe and manual assistive-technology passes, Spanish copy needs native review.

## 7. Next gate

1. Review the cross-app demo (steps above or screenshots) and ADR-019 → closes G4.
2. Then M5 per `PROMPTS/02_NEXT_MILESTONES.md`, which would also be the natural place to add the domains behind E2E-004/007/009.
