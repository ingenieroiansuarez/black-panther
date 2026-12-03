# Implementation status

**Milestone:** M6.5a, private events on the API: drafts, the event workspace and the events team (`docs/19_M6_PLAN.md`, ADR-026). M6.5 ships in three PRs (a: events, b: revisions, c: support, notifications and the event stream).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23).
**Date:** 2026-12-03. Earlier reports are in git history: M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Event drafts | Built. A customer starts a draft empty, from a package (Rooftop Night, Intimate Dinner) or from a free-text prompt (Panther AI's rule-based stand-in, first 500 characters). Drafted drinks follow the shelf: a sold-out or hidden bottle is swapped for a curated similar one in stock, and the draft says so. Saving recomputes the missing fields; the body's id must match the address. Drafts are private: anyone else's is not found | `events/events.test.ts` "event drafts" (5 tests) |
| Quote and cart | Built. The quote is recomputed from live catalog prices, never from the draft, and names the items whose quantity with the cart's would pass the 99-per-line limit. Only a complete draft goes in the cart, never silently capped; the cart remembers which lines came from which draft | same file |
| Event workspace | Built. Checking out a draft's lines opens the event (CONFIRMED, version 1, four checklist tasks, the quote total). Its services are booked for the event's start, not the delivery window (ADR-027 rule 2). A later partial checkout of the same draft links its orders to the event already open | `events.test.ts` "the event workspace" (4 tests) |
| Checklist and chat | Built. The organizer ticks tasks without changing the event version. The organizer and the events team chat; providers can't read it; the chat closes when the event is completed or cancelled. The outbox records who wrote, never the text | same file |
| Events team | Built. The team sees every event, a provider only those it has an order on, drivers and dispatch none. The team moves the event forward or puts it on hold; cancelling has its own command | `events.test.ts` "the events team" (4 tests), `security.test.ts` |
| Cancellation cascade | Built (ADR-027 rule 1). Cancelling cancels and refunds every open order, cancels their open bookings and puts their stock back (a line reported short stays off the shelf). All or nothing: if an order is already ready or on its way, or a professional has started, nothing changes and the blocking orders are named | same file, and the parity script |
| Event purchases stay the event's | Built (review fixes, engine and API alike). Checkout makes one order per provider and per event, so a plain purchase or another event's items never share an order with the event and survive its cancellation. An event's cart lines never merge with a plain purchase or another event (refused with the items named). A completed or cancelled event's remaining lines can't be bought: refused before payment, and checked again under the event's lock | `events.test.ts` "an event's purchases stay its own" (3 tests), `domain/event-cart.test.ts`, the parity script |
| Contract | 16 operations (15 new) under `/event-drafts`, `/events` and `/partner/events`, and 7 request and response schemas in `contracts/openapi.yaml`; the stale `EventDraft` seed schema now matches the Zod one | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Parity | One script through drafts (package, prompt, refusals), a partial checkout that opens the event and a later one that joins it, the bookings at the event's start, checklist, chat, who sees the event, the team's moves and the cancellation with every refund gives the same answers on the engine, the simulator and the API | `api/parity/event-parity.test.ts` |

## 2. Decisions

- **Three PRs for M6.5.** Events are bigger than planned, so M6.5 is split in three (recorded in `docs/19_M6_PLAN.md`); each keeps its own parity script.
- **Routes.** Drafts live at `/event-drafts`; the events team and providers use `/partner/events`, like the other staff queues. The unbuilt seed `POST /events` was replaced.
- **Another customer's event is not found**, for reads and writes alike, as with orders. The engine says FORBIDDEN_SCOPE on writes; it has only one customer, so this can't differ in the demo.
- **Lock order.** The event row is the last lock a command takes: checkout takes the cart and stock first and opens or links the event at its end; cancelling takes the orders, their bookings and the stock first, then the event. If checkout linked a new order to the event in between, the cancel is refused with VERSION_CONFLICT and nothing changes.
- **Cancel reason** is stored on the event, but not put in the outbox (free text stays out of the event stream, docs/12).

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 416 tests across the workspace (api 132 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 12 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- Event revisions (propose, approve, conflict, rebase) are M6.5b. The journal timeline, notifications, support tickets and credits, the SSE stream and booking expiry are M6.5c.
- A draft item whose listing was hidden is refused when it goes in the cart (out of stock); the engine lets it in and refuses it at checkout. Drafts swap hidden bottles first, so this only matters for a draft saved by hand.
- Development sign-in only. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.5a).
2. Next: M6.5b, event revisions and conflicts.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
