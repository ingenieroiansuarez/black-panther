# Implementation status

**Milestone:** M5 prototype hardening, slice **M5.3b**: the admin Control Center and driver app screens.
**Gate requested:** review of M5.3b. That completes M5.3. M5.4 (hardening and sign-off) is next, and M6 does not start until M5 is accepted.
**Date:** 2026-11-05. M0–M4, M5.1, M5.2 and M5.3a are merged (PRs #1–#8). Earlier reports are in git history (`docs/IMPLEMENTATION_STATUS.md` at each PR).

## 1. Scope (from `docs/07_SCREEN_INVENTORY.md`)

| Screens | Status | Evidence |
|---|---|---|
| SCR-AD-001 overview, 010 exceptions | From M3. Exceptions now link to the order | admin-web M3 e2e |
| SCR-AD-003/004 orders and detail | Board links to a detail page with its history | ops-web test |
| SCR-AD-005/009 dispatch and reassignment | From M3 and M4 | admin-web M3 e2e; cross-app M4 |
| SCR-AD-006/007 drivers and driver detail | Online state, current job, delivered and failed counts, job list | admin-web "M5.3b" e2e |
| SCR-AD-011..014 events and change approvals | From M5.1 and M5.2 | cross-app M5.2 |
| SCR-AD-015 professional bookings | Bookings inbox and detail, read-only for the admin | admin-web nav |
| SCR-AD-016/017 partners and partner detail | Directory, team, recent orders, listings | ops-web test; admin-web e2e |
| SCR-AD-018 catalog moderation | Hide or show any listing; prices stay with the provider | api-client m53b; cross-app "the org admin hides a listing" |
| SCR-AD-019/020/021 users, user detail, roles | Read-only directory, role filter, permissions per role | ops-web test; admin-web e2e |
| SCR-AD-022/023/024 support, ticket, AI escalation | From M5.1 (triage hands off to a person) | cross-app M5.1 |
| SCR-AD-025 notification center | Per-role platform feed with read state | api-client m53b; cross-app "a help request reaches support's notifications live" |
| SCR-AD-026..029 simulation console, scenario runner, clock, faults | Scenario runner on the shared simulator with confirm, checks and replay; clock and faults from M3 | cross-app "the scenario runner…" |
| SCR-AD-030/031 event journal, audit | From M3 | admin-web M3 e2e |
| SCR-AD-032 metrics | Counts and simulated sales | ops-web test |
| SCR-AD-033..037 flags, policy, integrations, health, localization | One honest System page, read-only | ops-web test; cross-app health check |
| SCR-AD-038 admin profile | Acting-as identity and permissions | admin-web e2e |
| SCR-DR-002..006, 008..016, 018 driver work and history | From M3 and M4 | driver-mobile M3 e2e |
| SCR-DR-017 earnings | Delivered and returned counts; pay is not calculated (business decision) | driver-mobile "M5.3b" e2e |
| SCR-DR-019/020 support, profile and settings | Profile tab: status, language, permissions, how to get help | same |
| Not built | Live operations map (AD-002), route optimization (AD-008), event resource matrix (AD-013 beyond the event list), driver onboarding (DR-001), active route map and navigation handoff (DR-007/011) | see §6 |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/index.ts`, `contracts/openapi.yaml`, parity test | `DELIVERY` notification aggregate; `Actor`, `Provider` schemas; `GET /admin/directory` |
| Domain | `packages/domain/src/ops.ts` | `catalog.moderate`, `directory.read` |
| Engine | `packages/api-client/src/{mock,types,rpc}.ts` | platform feed, `listDirectory`, moderation in `updateListing` |
| Simulator SDK | `packages/simulator-sdk/src/index.ts` | `listScenarios`, `runScenario` |
| Ops web kit | `packages/ops-web/src/views/admin.tsx`, `provider.tsx`, `orders.tsx`, `bookings.tsx`, `control.tsx` | drivers, partners, users, profile, metrics, scenarios, system; catalog moderation mode |
| Admin web | `apps/admin-web/src/app/**` | 16 nav entries, 10 new routes plus detail pages |
| Driver mobile | `apps/driver-mobile/src/{App,state}.tsx` | history summary, Profile tab |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | 130 keys, EN and ES parity enforced by tests |
| Tests | `packages/api-client/src/m53b.test.ts`, `packages/ops-web/src/admin-views.test.tsx`, `apps/driver-mobile/src/app.test.tsx`, `apps/admin-web/e2e/m53b.spec.ts`, `apps/driver-mobile/e2e/m53b.spec.ts`, `tests/e2e/specs/m53b-flows.spec.ts` | |
| Docs | ADR-023 in `docs/15_ADRS.md`, this report, `docs/screenshots/m5-3b/` | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm format` / `format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm test` | 13/13 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 28, contracts 7, api-client 55, simulator-api 8, simulator-sdk 6, ops-web 23, customer-web 2, customer-mobile 11, driver-mobile 4 |
| `pnpm build` | 6/6 pass |
| `pnpm test:e2e` | 84 passed: customer-web 38, customer-mobile 2, partners-web 14, professionals-web 8, admin-web 8 (4 new), driver-mobile 2 (1 new), **cross-app 12** (2 new), each cross-app test ending with replay parity |

## 4. Screenshots (`docs/screenshots/m5-3b/`)

| Moment | File |
|---|---|
| Dispatcher notifications: a delivery needs a driver | `m5-3b-admin-notifications-desktop.png` |
| Support agent hears about a new help request, live | `m5-3b-support-notification.png` |
| Partner detail with a listing hidden by the Org Admin | `m5-3b-admin-partner-detail-desktop.png` |
| Scenario runner after E2E-001 passed with replay | `m5-3b-scenario-runner.png` |
| System page at phone size | `m5-3b-admin-system-mobile.png` |
| Driver profile | `m5-3b-driver-profile.png` |

## 5. Demo

```bash
pnpm install
pnpm dev:sim                                  # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web dev            # http://localhost:3000/?sim=http://localhost:4000
pnpm --filter @bp/admin-web dev               # http://localhost:3003/?sim=http://localhost:4000
pnpm --filter @bp/driver-mobile web           # Expo web; add ?sim=http://localhost:4000
```

1. Notifications: act as Support Agent in admin-web and open Notifications. As the customer, open Help on an order and report a missing bottle. The request appears at once.
2. Moderation: act as Org Admin, open Catalog, and hide Sparkling Rosé. It leaves the customer catalog. The price field is not offered.
3. Scenarios: as Org Admin open Scenarios, run E2E-001 and confirm. Each check and the replay result are shown.
4. Driver: open the History and Profile tabs.

## 6. Known gaps (carried into M5.4 or later)

- No maps: no live operations map, route optimization, driver route or navigation handoff (ADR-021 §5).
- Users, partners, roles and organization are read-only. Invitations, role changes and suspensions wait for real identity. There is no event resource matrix beyond the events list.
- Driver pay, onboarding and account support are out of scope (business decision and real sign-in).
- Configuration flags and policies cannot be changed at runtime; they are code.
- Remaining M5 items (M5.4): automated axe and manual assistive-technology pass, observability traces, security test cases, CI hardening, the full traceability matrix and the signed-off demo checklist.
- Carried over: mobile verified through web export and jsdom, RPC bridge instead of the docs/06 REST matrix, Spanish copy needs native review.

## 7. Next gate

1. Review M5.3b (demo above or screenshots, ADR-023).
2. Then M5.4: hardening and sign-off.
