# Implementation status

**Milestone:** M6.5c1, support tickets and credits on the API (`docs/19_M6_PLAN.md`, ADR-026). M6.5 ships in four PRs (a: events, b: revisions, c1: support, c2: timeline, notifications, the event stream and scheduled jobs).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25).
**Date:** 2026-12-03. Earlier reports are in git history: M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Opening a request | Built. A customer opens a request, about one of their own orders or about anything. Panther AI's rule-based stand-in triages it: for "where is my order" it shares the order's status itself; anything else (missing, broken, a booking) goes to a person. Blank messages are refused; messages are cut to 1000 characters. Another customer's ticket or order is not found; staff profiles don't open tickets | `support/support.test.ts`, the parity script |
| The customer's side | Built. The customer replies (a ticket waiting on them goes back to its agent), marks the AI's answer as solving it, closes a resolved ticket, or reopens it with a message (back in the queue, unassigned). A resolved or closed ticket takes no replies until reopened | parity script |
| Support's side | Built. Support and the platform admin see every ticket (ticket.read). An agent takes a ticket (ticket.work, with the version they loaded), replies, and may wait for the customer. Only the assigned agent works a ticket; the platform admin may step in | parity script, `security.test.ts` |
| Resolution and credit | Built (docs/12). Resolving needs a note. A redelivery or a credit needs a linked order. A simulated credit goes to the demo wallet and is capped at what is left of the order total after earlier credits on it and a refund; above that is refused (FORBIDDEN_SCOPE, "needs a supervisor"). Two credits on the same order racing can't both use the room left | `support.test.ts` (5 tests), parity script |
| Privacy | Customer and agent text and resolution notes are stored with the ticket, never in the outbox or the audit log | `support.test.ts` |
| Contract | 12 operations under `/tickets` and `/support/tickets` and 4 request schemas in `contracts/openapi.yaml` (the seed `POST /tickets` now documents the real behavior) | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Parity | One script through a status question solved by the AI, a broken bottle (assign, ask back, credit, reopen, an admin steps in, redelivery), a question with no order, and the refusals on the way (blank messages, stale version, credit above what is left, credit without an order, staff without the right) gives the same answers on the engine, the simulator and the API | `api/parity/ticket-parity.test.ts` |

## 2. Decisions

- **M6.5c in two PRs.** Support is self-contained; the timeline, notifications, the SSE stream and the scheduled jobs all read the outbox and ship together next (recorded in `docs/19_M6_PLAN.md`).
- **Routes.** The customer's requests live at `/tickets`; support's queue at `/support/tickets`, with `If-Match` carrying the ticket version the agent loaded, as the other staff commands do.
- **Lock order.** The ticket row, then (for a credit or a redelivery) its order row. Locking the order serializes credits on it, so the cap holds under concurrency.
- **Credits** are ledger transactions from a `support_credits` account to the customer's wallet, source TICKET, so the wallet and the cap read the same records.
- **Opening on someone else's order is not found.** The engine has one customer, so it never checks; the API does.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 435 tests across the workspace (api 149 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 14 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- WAITING_PROVIDER exists in the ticket states but no command reaches it yet (same as the engine).
- The journal timeline, notifications, the SSE stream and the scheduled jobs (booking and substitution expiry) are M6.5c2.
- Development sign-in only. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.5c1).
2. Next: M6.5c2, timeline, notifications, the event stream and scheduled jobs.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
