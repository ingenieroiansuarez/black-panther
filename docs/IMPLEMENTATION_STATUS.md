# Implementation status

**Milestone:** M6.7c1, the STRIDE table and bounded retries with a dead-letter queue for the live event feed (`docs/19_M6_PLAN.md`, ADR-033). M6.7c2 (OpenTelemetry, load smoke, backup and restore drill) follows.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21), M6.4b (PR #23), M6.5a (PR #24), M6.5b (PR #25), M6.5c1 (PR #26), M6.5c2 (PR #27), M6.5c3 (PR #28), M6.6a (PR #29), M6.6b (PR #30), M6.6c1 (PR #31), M6.6c2 (PR #32), M6.7a (PR #33), redesign D1 to D3 (PRs #34, #35, #37), M6.7b on Vercel and Supabase (PR #38, ADR-032).
**Date:** 2026-12-22. Earlier reports are in git history: M6.7a at PR #33, M6.6c2 at PR #32, M6.6c1 at PR #31, M6.6b at PR #30, M6.6a at PR #29, M6.5c3 at PR #28, M6.5c2 at PR #27, M6.5c1 at PR #26, M6.5b at PR #25, M6.5a at PR #24, M6.4b at PR #23, M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| STRIDE table | Every threat seed in docs/12 with its STRIDE class, the defense in the API today, the test that shows it and what must change before production | `docs/12_SECURITY.md` "STRIDE table" |
| Bounded retries | A batch whose audience can't be worked out is retried on the next rounds; after 3 failed rounds at the same head its events are tried one by one | `event-hub.test.ts` "retries a failing batch, then sets the bad event aside", "a failure that clears before the last attempt sets nothing aside" |
| Dead-letter queue | An event that still fails is recorded in `outbox_dead_letters` (migration 011) with ids, topic, error name and attempts, and goes on with an empty audience; the other events reach their streams; a stream resuming from an older cursor is not stopped by it; the log carries no payload and no error message | `event-hub.test.ts` (same test) |
| Outage is not poison | Nothing is set aside while the database does not answer, nor when a lookup fails with a dropped connection or another transient error; the head waits | `event-hub.test.ts` "sets nothing aside while the database is unreachable", "a dropped connection while trying events one by one sets nothing aside" |
| One stream can't block others | A stream that throws is logged; the rest still get the batch | `event-hub.test.ts` "one stream that throws does not keep the batch from the others" |
| Dependency audit | New high advisory in plist (Expo's iOS build tooling only) accepted with a reason, pending the owner's review | ADR-024 §5 in `docs/15_ADRS.md`, `package.json` `auditConfig` |

The four tests that change behavior (dead letter, outage guard, transient lookup errors, stream isolation) were run against the old hub, or with the outage check removed, and fail there.

## 2. Decisions

- **Retries go where publishing can fail.** The outbox publisher only assigns positions; the step that can fail is the hub's audience lookup, so that is where retries and the dead-letter queue are (ADR-033 §1).
- **A dead letter still reaches platform roles.** It stays in the journal, so the operations team can see it; customers and providers miss that one live update and see the data on their next refresh.
- **The retry counter lives in each instance.** On Vercel every instance retries on its own requests; the dead-letter record is in the database, so once one instance sets an event aside, every instance skips its audience.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass |
| `pnpm test` | Pass, 492 tests across the workspace (api 193 against PostgreSQL, api-client 88, domain 55, simulator-api 30, ops-web 26 and the rest) |
| `pnpm test:contract`, `pnpm test:security` | Pass |
| `pnpm audit:deps` | Failed on `main` too, on the new plist advisory; passes after accepting it (see Scope) |
| `pnpm --filter @bp/e2e-cross-app test:e2e:api` | 41 of 42 passed in 3.0 minutes; the one failure was the keyboard skip-link check (no element had focus after the first Tab on one portal), unrelated to this change, and it passed when re-run alone. Recorded as a possible flake to watch |

## 4. Demo

Nothing new to click: the change is in how the API keeps live updates flowing when one event goes wrong. The tests above reproduce it. On the hosted demo the migration runs with the next production build from `main` (ADR-032 §3).

## 5. Known gaps

- Dead letters are not replayed or alerted on yet, and their count is not a metric; that comes with M6.7c2.
- Rate-limit counts are per API instance; on Vercel each function instance counts alone. A shared store before real users.
- The access code is one shared secret for everyone. Real sign-in replaces it, and the vendor is still to be chosen.
- On native mobile (not the web build) the session lasts while the app runs, and live updates are a refetch every 15 seconds.
- Feeds scan up to the latest 1000 matching journal entries per read; fine for the prototype.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.7c1), including the accepted plist advisory.
2. M6.7c2: OpenTelemetry traces and metrics (retries, dead letters, queue lag), a load smoke within the free plans' limits, and a backup and restore drill on the Supabase database.
3. Decision still ahead: which sign-in vendor.
