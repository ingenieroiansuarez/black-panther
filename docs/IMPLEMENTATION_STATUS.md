# Implementation status

**Milestone:** M6.6b, the customer apps on the API with a sign-in screen (`docs/19_M6_PLAN.md`, ADR-026, ADR-028, ADR-029). M6.6 ships in three PRs: a (REST client and the development simulation on the API, merged), b (this one), c (operations apps and every app's e2e on the API).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29).
**Date:** 2026-12-04. Earlier reports are in git history: M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Backend by configuration | customer-web and customer-mobile use the API when `NEXT_PUBLIC_API_URL` / `EXPO_PUBLIC_API_URL` is set, or a browser opens them with `?api=<local origin>` (remembered; `?api=off` or `?sim=` switch back). Otherwise nothing changes: shared simulator or in-app world | `api-client/session.test.ts`, `x:customer-api` |
| Sign-in screen | Web and mobile. It asks the API what it offers (`GET /v1/auth/methods`, new and public) and shows only that: today the demo customer account ("Continue as Customer A"). It says Google and the emailed code arrive with the sign-in service. Loading, unreachable with retry, nothing offered, sign-in failed, signing in and "your session ended" states; EN and ES; axe finds nothing serious | `identity.test.ts`, `x:customer-api` |
| Session | Token kept per API origin and checked on start, so a reload stays signed in. Any 401 returns to sign-in once with a notice and is not retried. Sign out ends the session on the server and here, even offline. Profile shows who is signed in and a Sign out button | `customer-session.test.ts`, `session.test.ts`, `x:customer-api` |
| Live updates | The client reads `/v1/events/stream` with fetch and the bearer token, resumes after the last position, and reconnects with growing pauses; views refetch on each notice. A partner accepting an order updates the customer's open order without a reload | `session.test.ts`, `customer-session.test.ts`, `x:customer-api` |
| Browsers on other origins | `CORS_ORIGINS` (exact origins, none by default, wildcards refused at start); preflights never use up a development fault | `identity.test.ts` |
| Contract | `/auth/methods` and `SignInMethod` in `contracts/openapi.yaml`, checked against the Zod schema | `openapi-parity.test.ts`, `contract.test.ts` |
| e2e on the API | New suite `tests/e2e/playwright.api.config.ts`: the API on a fresh PostgreSQL database plus the built customer apps; CI runs it in the e2e job with a PostgreSQL service | `tests/e2e/api-specs/customer-api.spec.ts` |
| Copy | "The service didn't respond" no longer promises nothing was changed (the answer may have been lost after the change was saved); "session ended" replaces "choose a demo actor" | i18n |

## 2. Decisions

- **No buttons that cannot work.** Google and email sign-in are not on the screen until a vendor's adapter offers them through `/auth/methods`; the screen says they are coming (ADR-029 §2).
- **Token in `localStorage` for the development provider**, tied to the API origin. A real provider may use an HttpOnly cookie or the platform's secure store instead (ADR-029 §3).
- **`?api=` accepts local origins only**, like `?sim=`, so a link cannot send someone's sign-in to another server.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has two warnings, both from before, no errors) |
| `pnpm test` | Pass, 469 tests across the workspace (api 175 against PostgreSQL, api-client 86, domain 55, simulator-api 30, ops-web 26, design-tokens 23 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | Pass, 5 tests: web sign-in, order and live accept; reload and sign out; session ended by a reset; API unreachable; mobile web sign-in and cart |
| customer-web, customer-mobile and cross-app e2e (`playwright test`) | Pass, 40, 2 and 31 tests: nothing changed for the simulator and in-app worlds |

## 4. Demo

Start the API with `CORS_ORIGINS` (see `apps/api/README.md`), then open the customer web app with `?api=http://localhost:4200`. Sign in as Customer A, add to the cart, check out, and watch the order change when a partner accepts it. Screenshots from the e2e run are in the CI artifact `playwright-report` (`tests/e2e/test-results/api/screenshots`).

## 5. Known gaps

- Real sign-in (Google, emailed code) waits for the vendor choice; the development provider is the only one.
- On native mobile (not the web build) the session lasts while the app runs, and live updates are a refetch every 15 seconds, because React Native cannot read a streamed response. A secure store and a native stream come with the real provider.
- The partner, professional, admin and driver apps stay on the simulator until M6.6c.
- Feeds scan up to the latest 1000 matching journal entries per read; fine for the prototype.
- WAITING_PROVIDER still has no command that reaches it (same as the engine). Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.6b).
2. Next: M6.6c, the operations apps on the API and every app's e2e against it.
3. Decisions still ahead: which sign-in vendor, and hosting (before M6.7).
