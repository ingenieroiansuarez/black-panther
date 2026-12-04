# Implementation status

**Milestone:** M6.6c1, the operations apps (partners, professionals, admin and driver) on the API, each with its own sign-in (`docs/19_M6_PLAN.md`, ADR-026, ADR-028, ADR-029 §7). M6.6c ships in two PRs: c1 (this one) and c2 (the remaining cross-app suites move to the API).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30).
**Date:** 2026-12-04. Earlier reports are in git history: M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Backend by configuration | partners-web, professionals-web and admin-web use the API when `NEXT_PUBLIC_API_URL` is set, driver-mobile when `EXPO_PUBLIC_API_URL` is set, or any of them with `?api=<local origin>` (same rules as the customer apps). Otherwise nothing changes: shared simulator or in-app world | `x:ops-api` |
| Sign-in per app | Each app offers only its own people's demo accounts ("Continue as Harbor Cellars · Partner"): partners 3, professionals 2, admin 3, driver 2. Loading, unreachable with retry, nothing offered, signing in, failed and "your session ended" states; EN and ES; axe finds nothing serious on each sign-in screen | `x:ops-api` |
| Who you are | On the API there is no demo actor switcher: the session decides. The header shows "Signed in as … · role" and a Sign out button (driver: name in the header, Sign out on Profile). A reload stays signed in; a 401 returns to sign-in once | `x:ops-api` |
| Live updates | Every ops view refetches on the event stream. In the e2e storyboard one order goes customer → partner accepts, prepares, readies → dispatch offers → driver picks up and completes with the simulated check, and every app shows each step without a reload | `x:ops-api` |
| Simulation console | Shown only when the API offers the development provider. It drives the API's `/v1/sim` (virtual clock, demo booking, reset); a reset ends every session and each app says so | `x:ops-api` |
| Admin views | System health reads `/v1/health/ready` on the API. The scenario runner says scenarios run on the simulator for now (M6.6c2) | `x:ops-api` |
| e2e on the API | The API suite now starts the four ops apps too (ports 4430 to 4460) and covers the storyboard, sign-in in each app and the console. Shared helpers in `tests/e2e/api-specs/helpers.ts` | `tests/e2e/api-specs/ops-api.spec.ts` |

## 2. Decisions

- **Split M6.6c.** c1 puts the ops apps on the API with sign-in and one end-to-end suite across all six apps; c2 moves the remaining cross-app suites (a11y, M5 flows, QA), adding a scenario runner on the API if they need one (`docs/19_M6_PLAN.md`).
- **Each app signs in only its own roles.** The account list comes from `GET /v1/auth/methods` and is filtered to that app's people; the API still authorizes every call by role (ADR-029 §7).
- **The console acts as the simulation, not as the signed-in person.** It signs its own demo sessions through the development provider, so a partner never gets admin powers from the console, and it is hidden where the provider is not offered.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has two warnings, both from before, no errors) |
| `pnpm test` | Pass, 470 tests across the workspace (api 175 against PostgreSQL, api-client 87, domain 55, ops-web 26 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | Pass, 11 tests: 5 customer (from M6.6b) and 6 new (storyboard across four apps, sign-in in partners, professionals, admin and driver, simulation console) |
| Existing e2e (`playwright test`) | Pass: customer-web 40, customer-mobile 2, partners 14, professionals 8, admin 8, driver 2, cross-app 31. Nothing changed for the simulator and in-app worlds |

## 4. Demo

Start the API with `CORS_ORIGINS` covering the app origins (see `apps/api/README.md`). Open the customer app, the partners app, the admin app at `/dispatch` and the driver app, each with `?api=http://localhost:4200`, and sign in to each. Place an order as Customer A and move it through the partner, dispatch and the driver; every screen updates live. Screenshots from the e2e run are in the CI artifact `playwright-report` (`tests/e2e/test-results/api/screenshots`).

## 5. Known gaps

- M6.6c2: the a11y, M5 flow and QA cross-app suites still run on the simulator; the scenario runner has no API version yet.
- Real sign-in (Google, emailed code) waits for the vendor choice; the development provider is the only one.
- On native mobile (not the web build) the session lasts while the app runs, and live updates are a refetch every 15 seconds.
- Feeds scan up to the latest 1000 matching journal entries per read; fine for the prototype.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.6c1).
2. Next: M6.6c2, the remaining cross-app suites on the API.
3. Decisions still ahead: which sign-in vendor, and hosting (before M6.7).
