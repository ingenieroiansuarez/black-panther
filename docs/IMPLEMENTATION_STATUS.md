# Implementation status

**Milestone:** M6.5c3, notifications and the event timeline on the API (`docs/19_M6_PLAN.md`, ADR-026). This closes M6.5 (a: events, b: revisions, c1: support, c2: publisher, stream and scheduled jobs, c3: notifications and timeline).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27).
**Date:** 2026-12-03. Earlier reports are in git history: M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Customer notifications | Built (docs/05 "Notifications"). `GET /v1/notifications` for a customer lists what others or the system did to their own orders, substitutions, events, revisions and requests for help, newest first, at most 50, with a link and the parameters the apps' i18n keys need. Their own actions are not news to them | `notifications/notifications.test.ts`, the parity scripts |
| Provider notifications | Built. A store or professional hears about new work (orders, bookings waiting or confirmed), customer cancellation requests, substitution answers and approved event changes that touch them. A service order is heard about as its booking. Nothing their own organization did | parity scripts |
| Platform notifications | Built. Dispatch hears about deliveries without a driver, declined offers and failed deliveries; support about new and reopened requests; the events team about revisions to approve; each only with the right its role holds. Drivers have no feed (FORBIDDEN_SCOPE) | parity scripts, `security.test.ts` |
| Read state | `POST /v1/notifications/read` marks everything up to a sequence as read for the current profile. Read state only moves forward and never past the journal; it is kept per profile, so switching profile has its own unread count | `notifications.test.ts`, ticket parity script |
| Event timeline | Built. `GET /v1/events/{id}/timeline` gives the organizer the event's history, newest first: the event's moves, its revisions, its orders' steps and their substitutions, each credited to the organizer, a provider or the team (the platform's automatic steps count as the team, as in the engine). Another customer's event is not found; staff profiles are refused | `notifications.test.ts`, event and revision parity scripts |
| One journal | Feeds and timelines are read from the published outbox, joined with the audit log for who acted; nothing is copied. To read like the engine, the API now journals every step: one event per order step (a declined cancellation is two), each new booking (waiting or confirmed), offers and declined offers, and which kind of line change an order had. Withdrawn revisions are journaled after the event move that withdrew them | parity scripts |
| Privacy | Feeds and timelines carry types, links and record names (an item's title, an event's title), never what customers or agents wrote | `notifications.test.ts` |
| Contract | `listNotifications` (now documented in full), `markNotificationsRead`, `getEventTimeline` and the `MarkNotificationsRead` schema in `contracts/openapi.yaml` | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Parity | The six domain parity scripts now also compare every profile's feed and the event timelines: the engine, the simulator and the API give the same notifications, links, unread counts and history | `api/parity/*-parity.test.ts` |

## 2. Decisions

- **Sequence = outbox position.** A feed read publishes what is committed first, so it shows a command's effects at once; positions only grow, so "read up to N" never skips an event.
- **Who acted** comes from the command's audit row. Where the engine credits someone else, the event names them: an automatic booking confirmation is the system's, a revision's new order is the organizer's.
- **Read state per profile** (membership), not per person: a store's staff profile and a customer profile of the same person read separately.
- **The engine's journal names** (`order.accepted`, `booking.pending`, `delivery.offer_declined`) are derived from the outbox topic and the new state, or given in the payload where the topic alone can't tell.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 449 tests across the workspace (api 162 against PostgreSQL, api-client 79, domain 55, simulator-api 30, ops-web 26, design-tokens 23, contracts 15 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- Feeds scan up to the latest 1000 matching journal entries per read; a long-lived production journal would want a read model. Fine for the prototype.
- A cancellation approved by the provider updates its bookings without journaling each booking (the engine does the same).
- WAITING_PROVIDER still has no command that reaches it (same as the engine).
- Development sign-in only. Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.5c3). That completes M6.5.
2. Next: M6.6, switching the apps from the simulator to the API. It needs the sign-in provider decision first.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
