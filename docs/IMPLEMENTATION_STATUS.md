# Implementation status

**Milestone:** M5.5, the four product rules in the prototype (`docs/19_M6_PLAN.md`, ADR-027).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). M6.1 merged (PR #16), M6.2 merged (PR #17). The four product rules were accepted as recommended on 2026-11-07.
**Date:** 2026-11-07. Earlier reports are in git history: M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Rule (ADR-027) | Status | Evidence |
|---|---|---|
| (1) Cancelling an event cascades | Built. `cancelEvent(id, reason)` for the events team cancels and refunds every open order of the event, frees its stock and cancels its bookings. All or nothing: refused, naming the orders, when one is ready, out for delivery, or has a booking under way. `advanceEvent` no longer cancels. Admin Events has "Cancel event" with a reason and a second confirmation | `domain/product-rules.test.ts`, `api-client/m55.test.ts`, `ops-web.test.tsx` |
| (2) Reschedules and added hours reach bookings | Built. Services bought for an event start at the event's time. A new date moves every open booking; added hours lengthen the booking and its order line instead of opening a second booking. A moved or longer booking stays confirmed only for automatic providers with a free slot; otherwise it goes back to the professional. A booking under way can't be moved, so the approval is refused | `domain/product-rules.test.ts`, `api-client/m55.test.ts` |
| (3) Portals for Event Company 1 and Coastal Sound DJ | Built. Partner Store 3 · Event Company 1 (partners portal) and Coastal Sound DJ (professionals portal), also seeded in the API | `api-client/m55.test.ts`, `api/security.test.ts` (matrix now 11 actors) |
| (4) Service booking redesign | Built in customer web and mobile: "Hours" for services, "Service address", "Your booking" with time, length and state, booking steps instead of delivery steps, state names in booking words (Requested, Confirmed, In progress) | `customer-web/e2e/flows` "ADR-027 rule 4", `domain/product-rules.test.ts` |

## 2. Decisions

- **Rules written once.** `planEventCancellation`, `planBookingChange`, `serviceStage`, `addressPurpose` and `orderStatusKey` are in `@bp/domain`, ready for the API in M6.3 and M6.4.
- **Booking states.** Two transitions were added to docs/05's machine: `CONFIRMED -> PENDING_ACCEPTANCE` (confirm again after a change) and `REQUESTED|PENDING_ACCEPTANCE -> CANCELLED` (an event cancelled before the professional answered).
- **Who cancels an event.** The events team (Org Admin), with a reason. Customers ask through the event chat or Help; a customer button can follow if wanted.
- **New customer query** `listOrderBookings(orderId)` on the mock engine and the simulator.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16.15)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint: existing warnings only) |
| `pnpm test` | Pass. `@bp/domain` 46 (12 new), `@bp/api-client` 77 (8 new), `@bp/ops-web` 26 (1 new), `@bp/api` 66, others unchanged |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm build`, `pnpm test:e2e` | Pass: customer-web 40 (2 new), customer-mobile 2, partners-web 14, professionals-web 8, admin-web 8, driver-mobile 2, cross-app 31 |

## 4. Demo

Rows 21 to 25 in `docs/18_DEMO_CHECKLIST.md` walk through the four rules in the running prototype.

## 5. Known gaps

- An event's length (`durationHours`) doesn't change service hours, and order delivery windows keep the time chosen at checkout.
- Customers can't cancel an event themselves (see §2).
- From M6: the API has no cart, checkout or orders yet (M6.3); development sign-in only; the outbox has no publisher yet (M6.5).
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M5.5).
2. Next: M6.3, cart, checkout and orders on the API.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
