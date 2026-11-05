# Implementation status

**Milestone:** M5 prototype hardening, slice **M5.2**: customer screen coverage on web and mobile, event changes flowing into partner orders, and a simulated wallet ledger.
**Gate requested:** review of M5.2. M5 ships as four reviewed slices (M5.1 domains and scenarios, M5.2 customer screens, M5.3 ops screens, M5.4 hardening and sign-off). M6 does not start until M5 is accepted.
**Date:** 2026-11-05. M0–M4 and M5.1 are merged (PRs #1–#6). The M5.1 report is in git history (`docs/IMPLEMENTATION_STATUS.md` at PR #6).

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md`)

M5: "Complete screen coverage, contract tests, E2E suite, accessibility audit, CI, observability traces, security test cases. Produce traceability matrix and signed-off demo checklist." M5.2 covers the customer side of "complete screen coverage" plus the two M5.1 gaps that customer screens depend on.

| Area | Screens | Status | Evidence |
|---|---|---|---|
| Search and browse | SCR-CW-002, 003 | Done (web). Mobile keeps its M2 catalog tabs; mobile search is a gap | customer-web e2e "search with filters in the URL" |
| Provider profile | SCR-CW-008 | Done (web) | same test |
| Tracking | SCR-CW-024, SCR-CM-025 | Schematic progress with driver name, no map (ADR-021 §5) | cross-app M4 delivery test now asserts tracking live |
| Substitution approval | SCR-CW-025, SCR-CM-027 | Web in M5.1; mobile now | customer-mobile "CM-027" |
| Event workspace, tasks, revisions | SCR-CW-027, 029, 031; SCR-CM-028, 030, 031 | Web in M5.1, item quantities added; mobile now | customer-mobile "CM-028..031"; cross-app "approved item change" |
| Event timeline | SCR-CW-028, SCR-CM-029 | Done | same tests |
| Event documents | SCR-CW-030 | Quote summary and run sheet, printable | cross-app "approved item change" checks the total |
| Event team chat | SCR-CW-033 | Done, with the team's reply box in admin Events | ops-web "the events team answers…"; cross-app |
| Help center | SCR-CW-034/035, SCR-CM-032 | Web in M5.1; mobile now | customer-mobile "CM-032..034" |
| Profile, role switcher | SCR-CW-036, 041; SCR-CM-035 | Done; role switcher links to the other demo apps (web) | customer-web e2e "profile, addresses…" |
| Addresses | SCR-CW-037 | Typed test addresses, no map picker | same test |
| Wallet | SCR-CW-038, SCR-CM-033 | Simulated ledger, pay with wallet at checkout | api-client m52; cross-app "support credit lands in the wallet…" |
| Promotions | SCR-CW-039 | Honest empty state (business decision, out of scope) | customer-web e2e |
| Notifications | SCR-CW-040, SCR-CM-034 | From the shared journal with a read pointer; bell with unread count | cross-app; customer-mobile |
| Event changes into orders | REQ-EVT-02 (M5.1 gap) | Increases create a partner order; decreases come off unstarted orders and refund | api-client m52; cross-app partner sees the new order |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/index.ts`, `contracts/openapi.yaml` | `WalletEntry`, `Wallet`, `Notification`, `NotificationFeed`, `TimelineEntry`, `EventMessage`, `OrderTracking`; parity test extended |
| Engine | `packages/api-client/src/{mock,types,rpc}.ts` | state v6 with v4/v5 migration; wallet ledger, notifications, timeline, chat, tracking, item changes into orders; `SIM_WALLET` pays from the balance |
| Customer web | `app/{search,providers/[id],addresses,wallet,notifications,promotions,profile}/page.tsx`, `orders/[id]/tracking.tsx`, `events/[id]/{extras.tsx,documents/page.tsx}`, `shell.tsx`, checkout | search, bell and profile in the top bar; wallet balance and its own refusal message at checkout |
| Customer mobile | `src/screens/{account,support,workspace}.tsx`, `orders.tsx`, `cart.tsx`, `App.tsx` | substitution card and tracking on the order, event workspace from Events, help center, wallet, notifications, profile; bell and profile in the header |
| Ops web kit | `packages/ops-web/src/views/events.tsx` | events team reads and answers organizer messages (`event.operate`) |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | about 150 keys, EN and ES parity enforced by tests |
| Tests | `packages/api-client/src/m52.test.ts`, `apps/customer-mobile/src/m52.test.tsx`, `apps/customer-web/e2e/m52.spec.ts`, `tests/e2e/specs/m52-flows.spec.ts`, ops-web test | |
| Docs | ADR-021, this report, `docs/screenshots/m5-2/` | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm format` / `format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm test` | 13/13 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 28, contracts 7, api-client 44, simulator-api 8 (all 10 scenarios with replay parity), simulator-sdk 6, ops-web 12, customer-web 2, customer-mobile 11, driver-mobile 3 |
| `pnpm build` | 6/6 pass |
| `pnpm test:e2e` | 65 passed: customer-web 38 (6 new), customer-mobile 2, partners-web 8, professionals-web 4, admin-web 4, driver-mobile 1, **cross-app 8** (2 new, and the M4 delivery test now checks live tracking), each cross-app test ending with replay parity |

## 4. Screenshots (`docs/screenshots/m5-2/`, from the cross-app run at phone size)

| Moment | File |
|---|---|
| Notifications with the resolved help request unread | `m5-2-customer-notifications.png` |
| Wallet after a $32.00 support credit | `m5-2-customer-wallet-credit.png` |
| Wallet after paying with it and the store declining: the refund comes back as credit | `m5-2-customer-wallet-refund.png` |
| Event workspace at version 2 with timeline and the team's chat reply | `m5-2-organizer-workspace.png` |
| Partner portal with the supplementary order an approved change created | `m5-2-partner-supplementary-order.png` |
| Order tracking while the driver is on the way | `m5-2-customer-tracking.png` |

## 5. Demo

```bash
pnpm install
pnpm dev:sim                                  # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web dev            # http://localhost:3000/?sim=http://localhost:4000
pnpm --filter @bp/partners-web dev            # http://localhost:3001/?sim=http://localhost:4000
pnpm --filter @bp/admin-web dev               # http://localhost:3003/events?sim=http://localhost:4000
pnpm --filter @bp/customer-mobile web         # Expo web; add ?sim=http://localhost:4000
```

1. Wallet: order something, open Help, report "A bottle arrived broken". In admin-web Support (act as Support Agent) assign and resolve with a credit. The customer's bell shows it; Wallet shows the balance; pay the next order with "Demo wallet".
2. Event change into orders: book an event from Panther AI, open it from Events, raise one item's quantity and send. In admin-web Events (act as Org Admin) approve; the Partner Portal gets a new order for the extra items. Use the chat on both sides.
3. Search: use the search icon, filter by kind or provider, open an item and then its provider.

## 6. Known gaps (carried into M5.3–M5.4)

- Customer mobile has no global search, onboarding, sign-in/OTP, location permission, voice or image input, or per-order chat (SCR-CM-001..005, 007, 015, 026). Sign-in stays simulated by demo actors.
- No maps: tracking is schematic and addresses are typed (SCR-CW-024/037, SCR-CM-020/025), by design for the prototype (ADR-021 §5).
- A guest-count change alone does not re-estimate event quantities; the organizer changes item quantities explicitly.
- Wallet-paid orders cannot be paid partly by wallet and partly by card.
- Mobile screens are verified through the web export and jsdom only; native builds and device screen readers are still a later gate (ADR-016).
- Remaining M5 items: ops screen coverage (M5.3); automated axe and manual assistive-technology pass, observability traces, security test cases, CI hardening, the full traceability matrix and the signed-off demo checklist (M5.4).
- Carried over: RPC bridge instead of the docs/06 REST matrix, Spanish copy needs native review.

## 7. Next gate

1. Review M5.2 (demo above or screenshots, ADR-021).
2. Then M5.3: partner, professional and admin screen coverage, including partner and professional event and support views.
