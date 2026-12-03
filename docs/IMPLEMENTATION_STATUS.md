# Implementation status

**Milestone:** M6.6a, one HTTP client for the whole API (`docs/19_M6_PLAN.md`, ADR-026, ADR-028). M6.6 ships in three PRs: a (this client and the development simulation on the API), b (customer apps on the API with a sign-in screen), c (operations apps and every app's e2e on the API).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28).
**Date:** 2026-12-03. Earlier reports are in git history: M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| REST client | Built. `createRestApi` (`packages/api-client/src/rest.ts`) implements every `CustomerApi` method and every per-actor `OpsApi` method as a call to the API. The route tables are typed against the interfaces, so a new method does not compile until it has a route. Versions go as `If-Match`, idempotency keys as `Idempotency-Key`; errors come back as the same `ApiError` codes the engine throws | `api/parity/*.test.ts` |
| Sessions | One bearer token per actor from a `SessionSource`. `devSessions` uses the development provider. A network failure on a read, or on a command with an idempotency key, is retried once; an expired session signs in again once | parity scripts |
| Parity through the client | The parity harness's API backend is now this client instead of its own route table: all seven domain scripts pass through it | `api/parity/*-parity.test.ts` |
| Missing routes | `GET /v1/partner/team` (people in the caller's organization) and `GET /v1/admin/audit` (the published journal as `AuditEvent`s, audit.read only). `me` uses `GET /v1/me` | `client-parity.test.ts` |
| Development simulation | With `SIMULATION=1` (refused in production): `GET /v1/sim/clock`, `POST /v1/sim/clock/advance` (bookings nobody answered and late substitution proposals expire), `POST /v1/sim/demo-orders`, `POST /v1/sim/faults` (NEXT_REQUEST_TIMEOUT, STOCK_DROP) and `POST /v1/sim/reset` (demo world again, every session ends, open streams close). Only `sim.control` roles drive it, as in the simulator's shared world; anyone signed in reads the clock. Without the setting the routes do not exist | `simulation/simulation.test.ts`, `client-parity.test.ts`, `identity.test.ts` |
| Virtual clock | Every business "now" in the API (order and booking times, checkout windows, revision dates, substitution limits, expiry jobs) reads one clock, which the simulation can move | `simulation.test.ts` |
| Contract | `listTeam`, `listAudit` and the five development routes in `contracts/openapi.yaml` (the seed's `/sim/reset` entry merged into one). The contract test now runs with the simulation on, so its routes are checked too | `api/contract.test.ts` |
| Sign-in decision | The product owner chose Google or email (a one-time code) through a managed sign-in service, behind `AuthAdapter` (ADR-028 §3). The screen comes in M6.6b; the vendor is still to pick | ADR-028 |

## 2. Decisions

- **Shared-world rules for the simulation.** On the simulator and the API, a customer reads the clock and nothing else; the in-app engine keeps its private customer controls. The client-parity script compares the API with the simulator on every key and with the engine on all but those three.
- **System actor in the journal** is the nil UUID, since the API does not depend on seeded actor ids.
- **Clock offset in the process.** The simulation runs one API instance; a restart starts the clock at the wall clock again.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 456 tests across the workspace (api 169 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 15 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype yet: the apps still use the simulator until M6.6b and M6.6c switch them by configuration.

## 5. Known gaps

- Feeds scan up to the latest 1000 matching journal entries per read; a long-lived production journal would want a read model. Fine for the prototype.
- A cancellation approved by the provider updates its bookings without journaling each booking (the engine does the same).
- WAITING_PROVIDER still has no command that reaches it (same as the engine).
- The client has no live subscription to `/v1/events/stream` yet; the apps get one in M6.6b.
- A reset closes open streams and ends every session; apps sign in again (the client does it on the next 401).
- Development sign-in only until a sign-in vendor is picked. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.6a).
2. Next: M6.6b, the customer apps on the API, with the sign-in screen (Google or email).
3. Decisions still ahead: which sign-in vendor, and hosting (before M6.7).
