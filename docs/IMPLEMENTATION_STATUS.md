# Implementation status

**Milestone:** M6.5b, event revisions and conflicts on the API (`docs/19_M6_PLAN.md`, ADR-026). M6.5 ships in three PRs (a: events, b: revisions, c: support, notifications and the event stream).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24).
**Date:** 2026-12-03. Earlier reports are in git history: M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Proposing a change | Built. The organizer proposes new details (date and time, length, guests, venue, items) against the event version they saw, with a note. The revision opens in review with its impact: price before and after, guest and length change, and which providers are affected. Refused: a stale version (VERSION_CONFLICT), unchanged details, a new start in the past, a bad field (named by its path), a completed or cancelled event. Another customer's event or revision is not found | `events/revisions.test.ts` "proposing a change" (3 tests), the parity script |
| Withdraw, conflict and rebase | Built. The organizer withdraws a change in review. An approval on a version that has moved on turns the revision into CONFLICT (invariant 4); the organizer rebases it once onto the current version, keeping only the fields it changed (three-way merge) | parity script |
| Deciding | Built. Only the platform admin decides (event.approve). Rejecting needs a reason. Approving applies the change in one transaction and raises the event version | `revisions.test.ts`, `security.test.ts` |
| Applying to the orders | Built (ADR-021, ADR-027 rule 2), same rules as the engine. Added service hours lengthen the booking already made instead of adding a second one. Other additions become one supplementary order per provider, booked for the event's start and charged the way the event was paid (card, or the demo wallet, which must cover it). Reductions come off the newest orders not yet being prepared, refunded; an order left empty is cancelled. A new date or time moves every booking. Anything that can't be done (sold out, already being prepared, a cut to a booked service, a short wallet) refuses the approval as a whole and the change stays in review | `revisions.test.ts` "approving a change" (4 tests), parity script |
| Finishing an event | Built. Completing or cancelling an event withdraws its changes still in review | parity script, `revisions.test.ts` |
| Events team queue | Built. The team and support see every revision; a provider those on events it has an order on; drivers and dispatch none | `revisions.test.ts`, `security.test.ts` |
| Contract | 6 operations (`/events/{id}/revisions`, `/event-revisions/{id}/withdraw` and `/rebase`, `/partner/event-revisions` and its `/decision`) and 2 request schemas in `contracts/openapi.yaml`; the unbuilt seed `/events/{id}/revisions/{revisionId}/approve` is gone | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Parity | One script through refusals, an approval with a supplementary order and a longer booking, a conflict, a rebase, a rejection, a reschedule with fewer drinks and a refund, a cut that can't apply, a withdrawal, a cancellation and a completion with changes in review, and who sees which revision, gives the same answers on the engine, the simulator and the API | `api/parity/revision-parity.test.ts` |

## 2. Decisions

- **Routes.** The organizer's revisions hang off their event (`/events/{id}/revisions`), with withdraw and rebase at `/event-revisions/{id}`; the events team uses `/partner/event-revisions`, like its other queues.
- **Lock order.** The revision is locked first, then orders, bookings, the wallet's cart row, stock, provider calendars and the event row last, as in M6.5a. Proposing holds the event row shared until it commits, so completing or cancelling the event either sees the new revision and withdraws it, or the proposal waits and is then refused (if a proposal lands between the two steps of a cancel, the cancel is refused with VERSION_CONFLICT and can simply be retried). If the event changed while an approval was being applied (another approval or a checkout), the approval is refused with VERSION_CONFLICT, nothing changes, and deciding again turns it into CONFLICT.
- **Who pays for a change.** Extra hours are charged the way the order they extend was paid; a supplementary order the way the event's oldest order was. An event bought in several checkouts can mix card and wallet, so the wallet check counts only the charges that really use it.
- **The supplementary order** reuses the checkout, address and delivery window of the event's oldest order (the engine now picks the oldest too).
- **Notes stay out of the event stream.** The organizer's note and the team's answer are stored on the revision, never in the outbox or the audit log.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 427 tests across the workspace (api 142 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 13 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- The journal timeline, notifications (including "your change was approved"), support tickets and credits, the SSE stream and booking expiry are M6.5c.
- A draft item whose listing was hidden is refused when it goes in the cart (out of stock); the engine lets it in and refuses it at checkout. Drafts swap hidden bottles first, so this only matters for a draft saved by hand.
- Development sign-in only. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.5b).
2. Next: M6.5c, support, notifications and the event stream.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
