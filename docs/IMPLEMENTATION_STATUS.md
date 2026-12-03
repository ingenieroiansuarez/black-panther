# Implementation status

**Milestone:** M6.5c2, the outbox publisher, the live event stream and scheduled booking expiry on the API (`docs/19_M6_PLAN.md`, ADR-026). M6.5 ships in five PRs (a: events, b: revisions, c1: support, c2: publisher, stream and scheduled jobs, c3: notifications and the event timeline).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26).
**Date:** 2026-12-03. Earlier reports are in git history: M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Booking expiry | Built (docs/05 "Booking"). A booking still waiting for the professional when its start time arrives expires, by the system, and the order follows its bookings (an order whose only booking expired is rejected and refunded). A confirmed booking is never expired by the clock. Runs every minute in `main.ts`, next to substitution expiry, one booking per transaction, order then booking locked | `fulfillment.test.ts` (new test) |
| Outbox publisher | Built (docs/03). The API publishes committed outbox events every second and gives each a position. Any number of API instances may run it: the outbox lets one publish at a time. The app starts even when the database is down | `platform/outbox.test.ts`, `platform/stream.test.ts` |
| Live stream | Built (docs/06 "Events and subscriptions"). `GET /v1/events/stream` sends server-sent events. A customer hears about their own orders, bookings, deliveries, substitutions, events, revisions, tickets and checkouts; a store or professional about records of their organization; a driver about deliveries assigned to them and open offers; platform roles that read the audit journal get every event in full. Others hear `change` notices with the topic and the record only, never a payload: they refetch. Message and note text is never in it | `stream.test.ts` (5 tests) |
| Resume | `?cursor=` or `Last-Event-ID` replays what was published after that position, once and in order, then continues live; with neither the stream starts now. Every frame's `id:` is its position. The session is rechecked before each live batch and at the 15-second ping, so signing out or switching profile ends the stream | `stream.test.ts` |
| Contract | `streamEvents` in `contracts/openapi.yaml` | `api/contract.test.ts` |

## 2. Decisions

- **M6.5c in three PRs.** The stream and the jobs are infrastructure; notifications and the event timeline are read models with parity scripts against the engine's feeds, so they ship next as M6.5c3 (recorded in `docs/19_M6_PLAN.md`).
- **Who hears what** is worked out once per published batch from the records each event is about (the order's customer and provider, the event's organizer and providers, the ticket's customer), not per open stream. Catalog listing changes concern everyone.
- **Notices, not data.** Like the simulator's stream, the stream tells clients what to refetch. Only roles with audit.read get the payloads, which never carry customer text (docs/12).
- **Bearer header only.** The stream takes the same `Authorization` header as every route; a token in the URL would end up in logs. Browser clients will use a fetch-based reader (M6.6).

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 441 tests across the workspace (api 155 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 14 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- Ending the stream on sign-out has no automated test of its own; switching profile does.
- Notifications (customer, provider, platform, with read state) and the event's journal timeline are M6.5c3.
- WAITING_PROVIDER still has no command that reaches it (same as the engine).
- Development sign-in only. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.5c2).
2. Next: M6.5c3, notifications and the event timeline.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
