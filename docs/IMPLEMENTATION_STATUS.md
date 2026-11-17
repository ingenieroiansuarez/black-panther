# Implementation status

**Milestone:** M6.4a, fulfillment on the API: store, professional, dispatch and driver (`docs/19_M6_PLAN.md`, ADR-026). M6.4 ships in two PRs; M6.4b adds substitutions and order tracking.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19).
**Date:** 2026-11-17. Earlier reports are in git history: M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Store order flow | Built. Accept, reject (with a reason; stock released, customer refunded), start preparing, ready. A ready order with products or rentals goes to the dispatch queue with the drop-off address and unit count only; any other order is handed over at once | `fulfillment.test.ts` "store" (3 tests) |
| Inventory counts | Built. A store counts its own stock quoting the version it loaded; every stock change (checkout, release, count) bumps the version, so a stale count is refused | `fulfillment.test.ts` "inventory counts" |
| Professional bookings | Built. Accept (refused with BOOKING_CONFLICT over confirmed hours), decline with a reason, check in, start, complete. The order follows its bookings: declined means rejected and refunded, completed means fulfilled. Check-in waits while the customer's cancellation is pending | `fulfillment.test.ts` "professional bookings" (4 tests) |
| Dispatch and driver | Built. Drivers go online or offline; dispatch offers a job to an online driver (a reassignment revokes the earlier driver and keeps the history); only that driver sees and takes it. Arrive, pick up with a check note, depart, arrive, then the simulated recipient check: passed delivers and fulfills the order; failed or an exception means a return, stock back on the shelf and a refund | `fulfillment.test.ts` "dispatch and driver" (3 tests) |
| Shared rule | `orderPathForBookings`, `needsDelivery`, `recipientCheckRequired`, `remainingPath` and `REFUNDED_ENDINGS` moved into `@bp/domain`; the engine now uses them too | `domain/fulfillment.test.ts` (4 tests) |
| Contract | 21 new routes and their schemas in `contracts/openapi.yaml`, checked against the Zod schemas | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Permissions | The threat-model matrix now checks inventory, bookings, deliveries, the driver list and driver status for all 11 demo actors | `api/security.test.ts` |
| Planner date check | Fixed. The planner checked the chosen date against the device's clock, while the draft picks it from the world's clock (which starts on 2026-11-06 for a reproducible demo). Once the real date passed that Saturday, "Saturday" was refused as past. Both customer apps now ask the world for its time; a customer may read the clock but still not change it | `simulator-api/qa.test.ts`, e2e `qa.spec.ts` "planner" |
| Parity | One script through the store, dispatch, a failed check and return, and a professional's day gives the same answers on the engine, the simulator and the API | `api/parity/fulfillment-parity.test.ts` |

## 2. Decisions

- **Two PRs for M6.4.** This one (M6.4a) has the store, professional, dispatch and driver flows. M6.4b adds substitutions (a store reports a short item and the customer approves or removes the proposal, with its time limit) and customer order tracking.
- **Lock order.** Every command locks the order first, then its booking or delivery, and stock rows in item id order, so concurrent commands wait instead of deadlocking. Confirming a booking locks the provider's calendar the same way checkout does.
- **Refunds in one place.** An order that ends rejected, cancelled or as a failed fulfillment is refunded by the same step that moves it, back to the wallet if the wallet paid and to the simulated card otherwise.
- **Drivers' starting state.** Driver A starts online and Driver B offline, as in the simulator.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16.15)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 368 tests across the workspace (api 102 against PostgreSQL, api-client 79, domain 50, simulator-api 30, ops-web 26, design-tokens 23 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Contract and security pass. **`audit:deps` fails** on a new high advisory, picomatch GHSA-fc5q-39xc-vjpf, reached only through the Expo CLI and Metro at build time, with no patched version published yet. Accepting it is the owner's decision (section 6) |
| `pnpm build`, `pnpm test:e2e` | Build passes; 105 Playwright tests pass across the apps and the cross-app suite |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- M6.4b: substitutions and order tracking on the API. Until then a store can't report a short item through the API.
- Bookings waiting for a professional don't expire on the API yet (the simulator's clock does that); M6.5 adds scheduled jobs with the outbox publisher.
- Event drafts in the cart and support credits are M6.5. Development sign-in only.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Decide on the picomatch advisory: accept it next to the image-size ones in `pnpm.auditConfig` (build-time only), or wait for a fix. CI's audit step fails until then.
2. GitHub Actions did not start on the last merge to main: GitHub reports a billing or spending-limit problem on the account.
3. Review and merge this PR (M6.4a).
4. Next: M6.4b, substitutions and order tracking.
5. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
