# Implementation status

**Milestone:** M6.4b, substitutions and order tracking on the API (`docs/19_M6_PLAN.md`, ADR-026). With M6.4a (PRs #20, #21) this completes M6.4.
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). Merged: M6.1 (PR #16), M6.2 (PR #17), M5.5 (PR #18), M6.3 (PR #19), M6.4a (PRs #20, #21).
**Date:** 2026-12-03. Earlier reports are in git history: M6.4a at PR #20, M6.3 at PR #19, M5.5 at PR #18, M6.2 at PR #17, M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Area | Status | Evidence |
|---|---|---|
| Shortage report | Built. A store reports a stocked item it can't supply on a new, accepted or preparing order, with a reason and the order version it loaded. The item's stock drops to zero, and Panther AI's deterministic stand-in proposes the first curated alternative from the same store that is listed and has enough stock, or none (with the reason as i18n keys). One proposal waits per order at a time | `substitutions.test.ts` "a store reports a short item" (3 tests) |
| Customer answer | Built. Approving revalidates the alternative's listing, price and stock, swaps the line (or joins an existing line of that item), takes the stock and settles the difference where the order was paid from: a cheaper item is refunded, a pricier one is paid from the wallet (refused if the wallet can't cover it) or charged to the simulated card. Removing takes the item off and refunds it; removing the last item cancels and refunds the order. Two answers at once: one wins | `substitutions.test.ts` "approval revalidates the alternative" (3 tests) |
| Order held | Built. Preparing and marking ready are refused with SUBSTITUTION_APPROVAL_REQUIRED while a proposal waits | same files, and the parity script |
| Time limit | Built. A proposal not answered in 30 minutes expires: the item comes off the order and is refunded, and the order moves on. Expiry runs on a one-minute timer in the API, and before the lists, an answer and the store's next step, so nobody acts on a proposal that has run out. An order that ends (rejected, cancelled, failed) retires its proposal, and the short item's stock stays at zero | `substitutions.test.ts` "the time limit" (3 tests) |
| Order tracking | Built. The customer sees the delivery state, the driver's display name and the simulated progress, for their own orders only; nothing else about the driver | `substitutions.test.ts` "order tracking" |
| Shared rules | `SHORTAGE_ORDER_STATES`, `CLOSED_ORDER_STATES` and `trackingProgress` moved into `@bp/domain`; the engine uses them too | `domain/m5.test.ts` |
| Contract | 5 routes (`GET /substitutions`, `POST /substitutions/{id}/decision`, `GET /orders/{id}/tracking`, `GET /partner/substitutions`, `POST /partner/orders/{id}/shortages`) and 2 request schemas in `contracts/openapi.yaml`, checked against the Zod schemas | `contracts/openapi-parity.test.ts`, `api/contract.test.ts` |
| Permissions | The threat-model matrix now checks both substitution lists for all 11 demo actors | `api/security.test.ts` |
| Parity | One script through refusals, an approved cheaper alternative, a removal with no alternative, a removal that cancels an order, the held store and tracking to the driver gives the same answers on the engine, the simulator and the API | `api/parity/substitution-parity.test.ts` |
| CI dependency audit | Fixed. New high and critical advisories in the Expo CLI and Metro toolchain (cross-spawn, ws, tar; build-time only) failed `pnpm audit:deps` once Actions ran again. Overridden to patched releases (ADR-024 (5)) | `pnpm audit:deps`, Expo web export and the Expo e2e smoke |

## 2. Decisions

- **Version in `If-Match`.** The seed contract had the substitution decision carry `expectedVersion` in the body. It now uses the `If-Match` header like every other M6 command (reversible; the simulator keeps its own RPC shape until M6.6).
- **Curated alternatives in the database.** The similar-items list moved from the engine's seed into a `catalog_similar_items` table, so stores can curate it later.
- **Wallet lock.** A pricier alternative on a wallet-paid order locks the customer's cart row before reading the balance, the same row checkout takes, so two spends can't both pass.
- **Card difference.** A pricier alternative on a card-paid order is recorded as a simulated card payment in the ledger (not shown in the wallet), so the ledger stays balanced and a later full refund returns exactly what was paid.
- **Expired answers.** Answering a proposal whose time ran out returns the expired proposal instead of an error, as the simulator does.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass (lint has warnings only, no errors) |
| `pnpm test` | Pass, 394 tests across the workspace (api 114 against PostgreSQL, api-client 79, domain 52, simulator-api 30, ops-web 26, design-tokens 23 and the rest) |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| `pnpm --filter @bp/customer-mobile --filter @bp/driver-mobile build`, customer-mobile Playwright smoke | Pass on the overridden toolchain |
| GitHub Actions | Runs again on GitHub-hosted runners (2026-12-03). The re-run on main passed Playwright and failed only the audit step, which this PR fixes |

## 4. Demo

Nothing changes in the running prototype: the apps still use the simulator until M6.6.

## 5. Known gaps

- Bookings waiting for a professional don't expire on the API yet (the simulator's clock does that); M6.5 adds scheduled jobs with the outbox publisher. The substitution timer here is the simplest form of that and moves there.
- Substitutions inside event revisions, event drafts in the cart and support credits are M6.5. Development sign-in only.
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.4b). That completes M6.4.
2. Next: M6.5, events, support and notifications.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
