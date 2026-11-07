# Implementation status

**Milestone:** M6.3, cart, checkout and orders on the API (`docs/19_M6_PLAN.md`, ADR-026).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). M6.1 merged (PR #16), M6.2 merged (PR #17), M5.5 merged (PR #18).
**Date:** 2026-11-07. Earlier reports are in git history: M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Cart | Built. One cart per customer, changed only under its row lock with the `@bp/domain` cart rules. Packages are refused (bought through the event planner), as are sold-out and hidden items | `commerce.test.ts` "cart" (3 tests) |
| Addresses | Built. Customer A starts with the simulator's fictional address | `commerce.test.ts` "addresses" |
| Checkout | Built. Combined and partial checkout, issues the customer resolves (accept what is left, or remove), cancel. Confirming locks the session, cart and stock rows, takes the simulated payment, reserves stock, and creates one order per provider plus the bookings for its services, all in one transaction | `commerce.test.ts` "checkout" (7 tests) |
| Payment and wallet | Built. Card payments go through `PaymentAdapter` (simulated only: SIM_CARD_OK approves, SIM_CARD_DECLINE declines). The wallet pays only when its balance covers the total. Money is a double-entry ledger whose postings must sum to zero per transaction (checked by the database at commit) | `commerce.test.ts`, ledger balance checked after each money test |
| Orders and bookings | Built. Customer order list, detail and bookings. Automatic providers confirm a free slot at once and the order is accepted; a clash or a manual provider leaves the booking waiting | `commerce.test.ts` "bookings created at checkout" |
| Cancellation | Built. The customer asks; the provider (or, for a service, the professional) approves or keeps the order. Approving returns the stock, cancels or declines the bookings and refunds: back to the card, or to the wallet as credit when the wallet paid | `commerce.test.ts` "orders: cancellation and refunds" (4 tests) |
| Contract | `contracts/openapi.yaml` has the 15 new routes and their schemas; the Zod schemas are checked against it | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Parity | One script from empty cart to refund gives the same answers on the engine, the simulator and the API | `api/parity/commerce-parity.test.ts` |

## 2. Decisions

- **Concurrency.** Stock rows are locked in id order, so two checkouts over the same items wait for each other and never deadlock. The loser of a race gets its session back as REQUIRES_ACTION, never a negative stock. The provider's calendar is locked while bookings are made, so two checkouts can't both take the same slot.
- **Idempotency.** Creating and confirming a checkout require an `Idempotency-Key`. A retry, even sent at the same moment, returns the first answer with `idempotent-replayed: true`; the same key for a different request is IDEMPOTENCY_CONFLICT.
- **Customers only.** Cart, checkout, orders, addresses and wallet answer only for a customer profile (FORBIDDEN_SCOPE otherwise). Another customer's order or checkout is RESOURCE_NOT_FOUND, so ids reveal nothing.
- **Simulator fix found by parity.** Over HTTP, an optional argument left out reached the simulator as `null` (for example "add to cart" without a quantity was refused). `@bp/simulator-sdk` now drops trailing missing arguments.
- **A cross-app test race fixed.** "A declined order refunds it as credit" picked the partner's first order card, which under load could be the earlier card-paid order. It now picks the wallet order by id.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16.15)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint: existing warnings only) |
| `pnpm test` | Pass. `@bp/api` 88 (22 new), `@bp/contracts` 10 (1 new), others unchanged |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm build`, `pnpm test:e2e` | Pass: customer-web 40, customer-mobile 2, partners-web 14, professionals-web 8, admin-web 8, driver-mobile 2, cross-app 31 |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6. The API can be tried with `apps/api/README.md` ("Run it") and the routes in its Commerce row.

## 5. Known gaps

- Partner acceptance and preparation, dispatch, and the professional's accept or decline are M6.4. Until then, a booking waiting for a professional can only end through a cancellation.
- Event drafts can't be added to the cart on the API yet (M6.5), and the wallet only gains credit from refunds of wallet-paid orders (support credits are M6.5).
- No outbox publisher yet (M6.5); development sign-in only.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.3).
2. Next: M6.4, fulfillment and bookings on the API.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
