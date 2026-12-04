# Implementation status

**Milestone:** M6.6c2, the cross-app suites on the API (`docs/19_M6_PLAN.md`, ADR-029 §8 and §9). This closes M6.6: every app runs on the production API with sign-in, and the cross-app flows, QA regressions and accessibility audit run against it.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30), M6.6c1 (PR #31).
**Date:** 2026-12-04. Earlier reports are in git history: M6.6c1 at PR #31, M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Cross-app flows on the API | M4 lost-response retry and injected timeout; M5.1 substitution (E2E-004), revision conflict (E2E-007), support credit (E2E-009); M5.2 wallet credit and refund, event item change with chat; M5.3 listing reprice and hide, partner dashboard and notifications, support notification and admin hiding a listing; the markup-as-text security case. Each person signs in to their own app | `api-specs/flows-api.spec.ts` (11) |
| QA regressions on the API | Hydration and first paint signed in, Spanish kept after reload, admin never refused, mobile language, planner stock limit with a live restock, phone-width overflow, no simulation controls for a customer, a professional's cancellation decision | `api-specs/qa-api.spec.ts` (7) |
| Accessibility on the API | axe (WCAG 2.2 AA, serious and critical fail) on every screen of the six apps, signed in, against a seeded record: 21 customer, 9 partner, 8 professional, 20 admin, 5 customer mobile, 3 driver; skip link on every portal | `api-specs/a11y-api.spec.ts` (7) |
| Journal instead of replay | The simulator suites check that replay rebuilds the live state; on the API the suites check that each step of a flow reached the published journal, in order (`expectJournaled`) | ADR-029 §8 |
| Fix: live notices after a reset | A change committed just after a simulation reset was never sent to open streams, and a publishing round under way during a reset could leave the hub past the new journal. The hub now reads the new journal from its start and discards a stale round | `event-hub.test.ts` (2 new, both fail before the fix), `x:flows-api` |
| Fix: customers hear about stock | A store's restock did not reach a customer's open planner or cart until their next action. Customers now get `catalog.availability_changed` (the item only, never the count) when a store's count changes | `stream.test.ts`, `x:qa-api` planner case |

## 2. Decisions

- **The simulator suites stay.** The simulator is still a supported backend (demos, offline work, per-app tests), so its suites keep running; the API suites run beside them in CI.
- **The scenario runner stays a simulator tool.** Its storyboards drive the engine directly; the API suites cover the same storyboards through the apps.
- **Replay is a simulator property.** The API keeps its record in PostgreSQL and publishes to the journal; the API suites check the journal (ADR-029 §8).

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has two warnings, both from before, no errors) |
| `pnpm test` | Pass, 472 tests across the workspace (api 177 against PostgreSQL, api-client 87, domain 55, simulator-api 30, ops-web 26 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | Pass, 36 tests in 2.7 minutes: 5 customer, 6 operations (M6.6b and M6.6c1), 11 flows, 7 QA, 7 accessibility |
| Simulator e2e suites | Not re-run: no app code changed in this slice, only the API's event hub and stream, which the simulator does not use |

## 4. Demo

As in M6.6c1: start the API with `CORS_ORIGINS` (see `apps/api/README.md`), open any app with `?api=http://localhost:4200` and sign in. The accessibility summary of the API run is written to `tests/e2e/test-results/api/a11y-summary.json`; screenshots are in the CI artifact `playwright-report`.

## 5. Known gaps

- Real sign-in (Google, emailed code) waits for the vendor choice; the development provider is the only one.
- On native mobile (not the web build) the session lasts while the app runs, and live updates are a refetch every 15 seconds.
- A sale does not tell other customers that availability changed (only a store's count does); their checkout still re-checks stock.
- Feeds scan up to the latest 1000 matching journal entries per read; fine for the prototype.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.6c2). M6.6 is then complete.
2. Next: M6.7, which needs the hosting decision.
3. Decisions still ahead: which sign-in vendor, and hosting.
