# Implementation status

**Milestone:** M2, customer vertical slice (web + mobile) on shared contracts and a seeded simulator adapter.
**Gate requested:** G2 (customer flows reviewed on web and mobile). M3 does not start until this gate is accepted.
**Date:** 2026-11-05. M0/M1 merged in PR #1. Nothing from M3–M6 was implemented.

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md`)

"Cover browse, mixed cart, partial checkout, AI event draft, event wizard, order tracking. Provide screenshot matrix and Playwright/mobile smoke evidence. Do not integrate live payment."

| Flow | Web | Mobile | Evidence |
|---|---|---|---|
| Browse + item detail (availability, qty capped at stock) | ✓ | ✓ | `flows.spec.ts` "item detail…", `app.test.tsx` "item detail…" |
| Mixed cart (product + service + package lines, provider groups) | ✓ | ✓ | FLOW-001 on both |
| Partial checkout (unticked lines stay in cart) | ✓ | ✓ | FLOW-001 / E2E-003 on both |
| Stock drops mid-checkout → customer must choose | ✓ | ✓ | "stock drops…" on both |
| Simulated payment decline → nothing changes → retry | ✓ | ✓ | E2E-010 on both |
| Injected timeout → error, no state change → retry | ✓ | ✓ | E2E-010 timeout on both |
| Address add + ZIP validation | ✓ | seeded addresses only | web FLOW-001 |
| ASAP / scheduled time with future-time validation | ✓ | ✓ (text entry, ADR-016) | FLOW-001 on both |
| Order tracking timeline to Delivered; state-gated cancel | ✓ | ✓ | FLOW-001, "order cancellation…" |
| Event package → 3-step planner → quote → cart | ✓ | ✓ | FLOW-002 / E2E-006 on both ($1,156.00) |
| Panther AI draft → explicit approval → planner, cart untouched | ✓ | ✓ | FLOW-003 on both |
| EN/ES | ✓ | ✓ | smoke tests on both |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/*` | Zod schemas mirroring `contracts/openapi.yaml`, parity test (ADR-014) |
| Domain | `packages/domain/src/*` | integer money, cart ops, partial checkout state machine, order lifecycle, event estimator + quote, deterministic prompt parser, DST-correct San Diego time helpers |
| API client | `packages/api-client/src/*` | `CustomerApi` interface + deterministic mock: seed data, latency, idempotency, rollback on error, fault injection, virtual provider steps (ADR-015) |
| i18n | `packages/i18n/src/locales/*` | ~110 new EN/ES keys for checkout, orders, planner, estimator assumptions, errors, simulation |
| Customer web | `apps/customer-web/src/app/**` | item detail, cart, `/checkout/[id]`, `/orders`, `/orders/[id]`, `/events`, `/events/new`, `/ai`, simulation panel |
| Customer mobile | `apps/customer-mobile/**` | Expo SDK 54 app, 10 screens, tab + stack navigation, same API/domain/i18n (ADR-016) |

## 3. Commands executed and results (local, Node 22, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm install` | pass |
| `pnpm format:check` | pass |
| `pnpm lint` | 9/9 tasks pass |
| `pnpm typecheck` | 9/9 tasks pass |
| `pnpm test` | 9/9 tasks pass: design-tokens 23, i18n 11, ui-web 16, ui-mobile 8, contracts 4, domain 15, api-client 11, customer-web 2, customer-mobile 8 |
| `pnpm build` | pass (Next.js production build + Expo Metro web export) |
| `customer-web`: `playwright test` (Pixel 7 + Desktop Chrome) | 32 passed (8 M1 smoke + 8 M2 flows, × 2 viewports) |
| `customer-mobile`: `playwright test` (iPhone 14 size, Metro web bundle) | 2 passed |

## 4. Screenshot matrix (`docs/screenshots/m2/`)

| Screen | Web phone (Pixel 7) | Web desktop | Mobile app (iPhone 14 size) |
|---|---|---|---|
| Home | `web-home-mobile.png` | `web-home-desktop.png` | `app-home.png` |
| Services browse | | | `app-services.png` |
| Cart, partial selection | `web-cart-partial-mobile.png` | `web-cart-partial-desktop.png` | `app-cart-partial.png` |
| Checkout | `web-checkout-mobile.png` | `web-checkout-desktop.png` | `app-checkout.png` |
| Stock-change issue | `web-checkout-issue-mobile.png` | `web-checkout-issue-desktop.png` | (covered by test) |
| Order placed | `web-checkout-success-mobile.png` | `web-checkout-success-desktop.png` | `app-checkout-success.png` |
| Order tracking | `web-order-tracking-mobile.png` | `web-order-tracking-desktop.png` | `app-order-tracking.png` |
| Planner resources | `web-wizard-resources-mobile.png` | `web-wizard-resources-desktop.png` | `app-wizard-resources.png` |
| Planner quote | `web-wizard-quote-mobile.png` | `web-wizard-quote-desktop.png` | `app-wizard-quote.png` |
| AI proposal | `web-ai-proposal-mobile.png` | `web-ai-proposal-desktop.png` | `app-ai-proposal.png` |

Web shots are full-page captures, so the fixed bottom tab bar appears mid-page in tall screens; in the browser it stays pinned to the viewport.

## 5. Demo

```bash
pnpm install
pnpm --filter @bp/customer-web dev        # http://localhost:3000
pnpm --filter @bp/customer-mobile start   # Expo dev server; press w for web or scan with Expo Go
```

Try on web: add rosé, ice and the mixologist, untick the mixologist in the cart, check out 2 selected, add a test address (try ZIP "12" first), schedule a past time (rejected) then a future one, place the order, open Orders and press "Simulate next step" until Delivered. Use "Simulation tools" (bottom of each page) to fail the next request or drop stock before checkout. Pick "Test card that is declined" to see the decline path.

## 6. Known gaps

- **Mobile verification is web-rendered.** The Expo app is tested through react-native-web and its Metro web export. No iOS/Android simulator, device, Expo Go or screen-reader run was possible in this environment (ADR-016).
- Mobile has no address-add form, no simulation panel (faults are injected in tests only) and keeps state in memory.
- Of the 35 customer-mobile views in `docs/07_SCREEN_INVENTORY.md`, M2 covers the browse → cart → checkout → tracking → events → AI path (about 15 views). Onboarding, sign-in/OTP, location permission, search, maps, chat, substitutions, event workspace/tasks/revisions, wallet, notifications and profile are not built.
- No auth or authorization yet: the mock acts as a single fictional customer. Server-side authorization arrives with `simulator-api` (M4).
- Panther AI is a deterministic rule-based parser, not an LLM (by design for M2).
- Palette and mascot remain placeholders (approved direction for M2, final art pending).
- Automated axe checks on full pages and manual VoiceOver/TalkBack/NVDA passes are still open.
- Spanish copy needs native review.

## 7. Next gate

1. Review the flows (demo steps above or the screenshot matrix) and ADR-014…016 → closes G2.
2. Then M3 per `docs/14_ROADMAP.md`.
