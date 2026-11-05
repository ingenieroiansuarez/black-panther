# Implementation status

**Milestone:** M3, operations surfaces: Partners, Professionals, Control Center and Driver, with permission-aware demo actors and an event journal.
**Gate requested:** G3 (operations views and storyboard reviewed). M4 (shared `simulator-api`) does not start until this gate is accepted.
**Date:** 2026-11-05. M0/M1 (PR #1), M2 (PR #2) and M2 review fixes (PR #3) are merged. The M2 report is in git history (`docs/IMPLEMENTATION_STATUS.md` at PR #3).

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md`)

"Implement Driver, Partners, Professionals and Control Center key views with permission-aware demo actors and event-driven state. Every view must handle loading/error/empty and concurrency. Show cross-app storyboard."

| Requirement | Where | Evidence |
|---|---|---|
| Partners: accept / reject with reason / prepare / ready / cancellation decisions | `apps/partners-web` `/` | partners e2e "empty queue…", "rejection needs a reason…"; ops-web test 1–2 |
| Partners: inventory with validation and versioned saves | `apps/partners-web` `/inventory` | partners e2e "inventory…"; ops-web "inventory…" |
| Professionals: manual confirmation, double-booking refusal, decline reason, check-in → complete, expiry on virtual clock | `apps/professionals-web` | pros e2e (2 tests); api-client E2E-005 |
| Control Center: overview + exceptions, dispatch (offer, reassign, history, driver availability), all orders, event journal | `apps/admin-web` | admin e2e storyboard; api-client E2E-008 |
| Driver: availability, offers accept/decline, pickup check note, transit, **simulated** recipient check, exception report, return, history | `apps/driver-mobile` | driver vitest (3), driver Playwright on Metro web build |
| Permission-aware actors | adapter `authorize()` + actor switcher in every app | api-client "enforces roles, tenant boundaries…"; partners e2e (Harbor vs Gaslamp); admin e2e (Support read-only); driver vitest (Driver B can't see A's offer) |
| Event-driven state | append-only journal, docs/05 event shape, monotonic sequence, correlation id per command | api-client E2E-001 journal assertions; admin e2e journal page |
| Loading / error / empty / retry | `QueryState` (web) and `ErrorState` (mobile) on every view | ops-web "journal… retry"; driver vitest "errors offer retry"; partners e2e timeout |
| Concurrency | every command sends the version it read; stale writes get `VERSION_CONFLICT` and the view refreshes | ops-web test 1 (two tabs); api-client version tests |
| Cross-app storyboard | simulation console "Run other actors' next step" (ADR-017) | admin e2e "cross-app storyboard: order → partner prep → dispatch → driver → delivered"; api-client FLOW-005 |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/index.ts`, `contracts/openapi.yaml` | Role, Actor, Delivery (+ assignment history, evidence, drop-off snapshot), Booking, InventoryPosition, AuditEvent; parity test extended |
| Domain | `packages/domain/src/ops.ts` | delivery and booking transition tables (docs/05), `findBookingConflict`, `ROLE_ACTIONS`, `authorize`, `assertVersion` |
| API client | `packages/api-client/src/{mock,types,seed,simulate}.ts` | `MockApi.ops(actorId)` per demo actor over the same state; virtual clock; audit journal; `stepOtherActors` storyboard driver |
| Ops web kit | `packages/ops-web` (new) | provider, shell (actor switcher, simulation console, toast), views, shared CSS (ADR-018) |
| Partners portal | `apps/partners-web` (Next 15) | orders, inventory |
| Professionals portal | `apps/professionals-web` (Next 15) | bookings |
| Control Center | `apps/admin-web` (Next 15) | overview, dispatch, orders, journal |
| Driver app | `apps/driver-mobile` (Expo SDK 54) | work + history tabs, simulation tools |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | ~175 new EN/ES keys (roles, states, ops, driver) |
| CI | `.github/workflows/ci.yml`, root `test:e2e` | e2e job builds and runs all six apps |

Demo actors (fictional, docs/10): Customer A, Partner Store 1 · Harbor Cellars, Partner Store 2 · Gaslamp Mixers, Independent Bartender 1, Driver A, Driver B, Dispatcher, Support Agent, Org Admin.

## 3. Commands executed and results (local, Node 22, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm install` | pass |
| `pnpm format:check` | pass |
| `pnpm lint` | 14/14 tasks pass |
| `pnpm typecheck` | 14/14 tasks pass |
| `pnpm test` | 11/11 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 20, contracts 5, api-client 21, ops-web 7, customer-web 2, customer-mobile 8, driver-mobile 3 |
| `pnpm build` | 6/6 pass (4 Next.js builds, 2 Expo Metro web exports) |
| `CI=1 pnpm test:e2e` | 51 passed: customer-web 32, customer-mobile 2, partners-web 8, professionals-web 4, admin-web 4, driver-mobile 1 |

## 4. Screenshot matrix (`docs/screenshots/m3/`)

| Screen | Phone (Pixel 7 / iPhone 14) | Desktop |
|---|---|---|
| Partners: new order | `partners-new-order-mobile.png` | `partners-new-order-desktop.png` |
| Partners: ready, waiting for driver | `partners-ready-mobile.png` | `partners-ready-desktop.png` |
| Partners: inventory | `partners-inventory-mobile.png` | `partners-inventory-desktop.png` |
| Professionals: two requests | `pros-requests-mobile.png` | `pros-requests-desktop.png` |
| Professionals: job in progress | `pros-in-progress-mobile.png` | `pros-in-progress-desktop.png` |
| Control Center: overview | `admin-overview-mobile.png` | `admin-overview-desktop.png` |
| Control Center: dispatch | `admin-dispatch-mobile.png` | `admin-dispatch-desktop.png` |
| Control Center: event journal | `admin-journal-mobile.png` | `admin-journal-desktop.png` |
| Driver: offer / pickup check / recipient check / history | `driver-offer.png`, `driver-pickup.png`, `driver-verify.png`, `driver-history.png` | n/a |

## 5. Demo

```bash
pnpm install
pnpm --filter @bp/admin-web dev           # Control Center  http://localhost:3003
pnpm --filter @bp/partners-web dev        # Partner Portal  http://localhost:3001
pnpm --filter @bp/professionals-web dev   # Professionals   http://localhost:3002
pnpm --filter @bp/driver-mobile start     # Expo; press w for web
```

Storyboard in the Control Center: "Place demo delivery order", then "Run other actors' next step" until both deliveries wait for a driver; open Dispatch and send an offer to Driver A; keep running other actors' steps until it shows Delivered; open Event journal to see every step in order. Switch to Support Agent to see dispatch read-only. "Fail next request" makes the next call time out with no state change.

In any other portal the console plays the roles that portal does not own, so a partner can watch dispatch and drivers act on its order, and the driver app can receive an offer.

## 6. Known gaps

- **No cross-app shared state yet.** Each portal runs its own simulated world (ADR-017); the storyboard is shown inside each app by simulating the other actors through their own permissions. Real cross-app sync, event replay and server-side authorization come with `simulator-api` in M4.
- Driver app verification is web-rendered (react-native-web + Metro web export). No device, simulator or screen-reader run (ADR-016). No maps, routing, push notifications or photo evidence; evidence is text notes only.
- Demo actor switching stands in for sign-in; there is no identity provider.
- Screen inventory coverage is partial: these are the key operational views, not all of `docs/07_SCREEN_INVENTORY.md` (e.g. partner catalog editing, payouts, reports, support case tools, admin configuration, professional profile/availability calendar are not built).
- Customer apps do not yet show driver progress from the ops world (different worlds until M4).
- Automated axe checks on full pages and manual assistive-technology passes are still open. Spanish copy needs native review.

## 7. Next gate

1. Review the portals (demo steps or screenshot matrix) and ADR-017/018 → closes G3.
2. Then M4: `simulator-api` with shared server-side state, virtual clock, deterministic seeds and event replay, replacing the per-app mock worlds.
