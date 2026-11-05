# Implementation status

**Milestone:** M5 prototype hardening, slice **M5.3a**: partner and professional portal screens on the shared engine.
**Gate requested:** review of M5.3a. M5.3 ships as two PRs (M5.3a partner and professional, M5.3b admin and driver), then M5.4 hardening and sign-off. M6 does not start until M5 is accepted.
**Date:** 2026-11-05. M0–M4, M5.1 and M5.2 are merged (PRs #1–#7). Earlier reports are in git history (`docs/IMPLEMENTATION_STATUS.md` at each PR).

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md` and `docs/07_SCREEN_INVENTORY.md`)

M5: "Complete screen coverage, …". M5.3a covers the SCR-PA and SCR-PR screens that the partner and professional portals can honestly show with simulated data.

| Screens | Status | Evidence |
|---|---|---|
| SCR-PA-001 dashboard, SCR-PR-001 home | Tiles with counts that link to the filtered queue, inventory and notifications. Pro onboarding itself is not built (sign-in stays simulated) | partners-web and professionals-web "M5.3a" e2e; ops-web provider-views test |
| SCR-PA-009/011/012/014 incoming, preparation, exceptions, history | One queue with a stage filter in the URL (`?stage=`) | same; cross-app "a new customer order shows on the dashboard" |
| SCR-PA-010 order detail, SCR-PA-013 substitutions | Detail page with lines, state actions and full history by actor; substitution reporting was M5.1 | partners-web "order detail shows its history" |
| SCR-PA-003/004/015, SCR-PR-004 catalog and services | Price and visibility, validated and versioned; customers see it at once, carts keep the shown price | api-client m53; cross-app "a partner reprices and hides a listing" |
| SCR-PA-006/007 inventory | From M3, linked from the dashboard | partners-web M3 e2e |
| SCR-PA-017, SCR-PR-012 equipment | Rentals appear in the catalog with their stock; no separate resource scheduler | ops-web test |
| SCR-PA-018/019, SCR-PR-008/009/010 bookings | Inbox from M3 plus a booking detail page with accept, decline and the service run | professionals-web "M5.3a" e2e |
| SCR-PR-006 calendar | Requests and confirmed jobs grouped by San Diego day | same |
| SCR-PR-013/014/019 events | Events the provider supplies, its own orders in them, and the changes that affect it; no organizer chat | api-client m53 "providers see only events they supply" |
| SCR-PA-020, SCR-PR-011/024 team and permissions | Read-only roster and the role's permissions | ops-web test |
| SCR-PA-022, SCR-PR-022 notifications | Per-organization feed from the journal with a read pointer | api-client m53; cross-app |
| SCR-PA-023 analytics | Counts and simulated sales from the provider's own orders, no advice | ops-web test |
| SCR-PA-024, SCR-PR-002 organization and profile | Read-only profile; switching organizations uses the "Acting as" switcher (SCR-PA-002, SCR-PR-023) | ops-web test |
| Not built in M5.3a | Variants (PA-005), availability calendar and rules (PA-008/016, PR-007), pricing simulator (PR-005), portfolio (PR-003), messages (PA-021, PR-020), provider support (PA-025, PR-025), task board, check-in screen, documents and timeline for providers (PR-015..018), pro history page (PR-021, the bookings inbox has a history group) | see §6 |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/index.ts`, `contracts/openapi.yaml` | `CatalogListing`; CATALOG audit aggregate; BOOKING notification aggregate; `PATCH /partner/catalog/{itemId}` |
| Domain | `packages/domain/src/ops.ts` | `catalog.read`, `catalog.edit`; providers gain `event.read` |
| Engine | `packages/api-client/src/{mock,types,rpc}.ts` | state v7 with v4–v6 migration; listings, provider feed, team, provider-scoped events; RPC allowlist |
| Ops web kit | `packages/ops-web/src/views/{provider,orders,bookings}.tsx`, `shell.tsx`, `ops.css` | dashboards, catalog, notifications, team, provider events, analytics, organization, order and booking detail, calendar, stage filter, `useOpsLink` |
| Partner portal | `apps/partners-web/src/app/**` | Orders, Catalog, Inventory, Events, Notifications, Analytics, Team, Organization |
| Professional portal | `apps/professionals-web/src/app/**` | Bookings, Calendar, Services, Events, Notifications, Team, Profile |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | 123 keys, EN and ES parity enforced by tests |
| Tests | `packages/api-client/src/m53.test.ts`, `packages/ops-web/src/provider-views.test.tsx`, `apps/{partners,professionals}-web/e2e/m53a.spec.ts`, `tests/e2e/specs/m53a-flows.spec.ts` | |
| Docs | ADR-022 in `docs/15_ADRS.md`, this report, `docs/screenshots/m5-3a/` | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm format` / `format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm test` | 13/13 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 28, contracts 7, api-client 51, simulator-api 8, simulator-sdk 6, ops-web 18, customer-web 2, customer-mobile 11, driver-mobile 3 |
| `pnpm build` | 6/6 pass |
| `pnpm test:e2e` | 77 passed: customer-web 38, customer-mobile 2, partners-web 14 (6 new), professionals-web 8 (4 new), admin-web 4, driver-mobile 1, **cross-app 10** (2 new), each cross-app test ending with replay parity |

## 4. Screenshots (`docs/screenshots/m5-3a/`)

| Moment | File |
|---|---|
| Partner dashboard with a new order | `m5-3a-partners-dashboard-desktop.png` |
| Order detail with history, phone size | `m5-3a-partners-order-detail-mobile.png` |
| Catalog after a price change and hiding a listing | `m5-3a-partner-catalog-hidden.png` |
| Customer catalog without the hidden listing | `m5-3a-customer-catalog-without-hidden.png` |
| Partner notifications after a customer order | `m5-3a-partner-notifications.png` |
| Partner analytics | `m5-3a-partners-analytics-desktop.png` |
| Professional home with a booking request | `m5-3a-pros-dashboard-desktop.png` |
| Booking detail after accepting, phone size | `m5-3a-pros-booking-detail-mobile.png` |
| Professional services | `m5-3a-pros-services-desktop.png` |

## 5. Demo

```bash
pnpm install
pnpm dev:sim                                  # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web dev            # http://localhost:3000/?sim=http://localhost:4000
pnpm --filter @bp/partners-web dev            # http://localhost:3001/?sim=http://localhost:4000
pnpm --filter @bp/professionals-web dev       # http://localhost:3002/?sim=http://localhost:4000
```

1. Catalog: in the Partner Portal open Catalog, set Sparkling Rosé to 35.50 and save. The customer's item page shows $35.50; a cart that already had it keeps $32.00. Hide it: it leaves the customer catalog.
2. Orders: place an order as the customer. The partner dashboard shows one new order and one unread notification; the notification opens the order detail and its history.
3. Professional: use "Demo booking" in the simulation panel, open Calendar, then the booking, and accept it.

## 6. Known gaps (carried into M5.3b–M5.4)

- Not built: product variants, availability calendar and rules, pricing simulator, portfolio, provider messages, provider support, provider task board, documents and timeline, a dedicated pro history page, onboarding. Team and organization are read-only.
- Listings change price and visibility only; titles, descriptions and media stay seeded.
- Providers cannot read the organizer's chat with the events team (by design, ADR-022 §3).
- Clicking "Hide" right after "Save price", before the card refreshes, gets an honest `VERSION_CONFLICT` message; the next click works.
- Carried over: no maps, simulated sign-in, mobile verified through web export and jsdom, RPC bridge instead of the docs/06 REST matrix, Spanish copy needs native review.
- Remaining M5 items: admin and driver screens (M5.3b); automated axe and manual assistive-technology pass, observability traces, security test cases, CI hardening, the full traceability matrix and the signed-off demo checklist (M5.4).

## 7. Next gate

1. Review M5.3a (demo above or screenshots, ADR-022).
2. Then M5.3b: admin and driver screen coverage.
