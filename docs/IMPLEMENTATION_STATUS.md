# Implementation status

**Milestone:** M5 prototype hardening, slice **M5.1**: the missing domains (substitution, event workspace, support) end to end, so all ten storyboard scenarios run.
**Gate requested:** review of M5.1. M5 ships as four reviewed slices (M5.1 domains and scenarios, M5.2 customer screens, M5.3 ops screens, M5.4 hardening and sign-off). M6 does not start until M5 is accepted.
**Date:** 2026-11-05. M0–M4 are merged (PRs #1–#5). The M4 report is in git history (`docs/IMPLEMENTATION_STATUS.md` at PR #5).

## 1. Scope (from `PROMPTS/02_NEXT_MILESTONES.md`)

M5: "Complete screen coverage, contract tests, E2E suite, accessibility audit, CI, observability traces, security test cases. Produce traceability matrix and signed-off demo checklist." M5.1 covers the domain and E2E part that blocked the rest: the three scenarios M4 left PENDING.

| Requirement | Scenario | Where | Evidence |
|---|---|---|---|
| REQ-SUB-01 substitution needs customer approval | E2E-004 | `@bp/domain` `suggestSubstitute`; engine `reportShortage`, `decideSubstitution`; customer order page (SCR-CW-025); partner order card | domain "substitute suggester"; api-client "substitutions"; simulator-api scenario E2E-004; ops-web "partner reports an unavailable item…"; cross-app "E2E-004" |
| REQ-EVT-02 event revisions with impact and conflict handling | E2E-007 | `revisionImpact`, revision state machine; engine `proposeEventRevision`, `decideEventRevision`, `rebaseEventRevision`; customer workspace (SCR-CW-027..032); admin Events view | domain "revision impact"; api-client "event workspace and revisions"; scenario E2E-007; ops-web "org admin approves a change…"; cross-app "E2E-007" |
| REQ-COM-01 support with AI triage, human money decisions | E2E-009 | `triageSupportMessage`, `assertCreditWithinOrder`; engine tickets; customer help center (SCR-CW-034/035); admin Support inbox | domain "support triage and credit limit"; api-client "support"; scenario E2E-009; ops-web "support assigns, replies and resolves…"; cross-app "E2E-009" |
| Contracts frozen for the new resources | all three | Zod schemas in `@bp/contracts`, OpenAPI paths and components | contracts parity test (M5 resources) |
| Authorization in the adapter | all three | new role actions (ADR-020 §4) | api-client tests assert `FORBIDDEN_SCOPE` for wrong org and wrong role; ops-web views show a refusal for roles without read access |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Contracts | `packages/contracts/src/index.ts`, `contracts/openapi.yaml` | `Substitution`, `EventRecord`, `EventRevision`, `RevisionImpact`, `SupportTicket`, `TicketMessage` and their states |
| Domain rules | `packages/domain/src/m5.ts`, `ops.ts` | state machines, suggester, impact, triage, credit cap, role actions |
| Engine | `packages/api-client/src/{mock,seed,types,rpc}.ts` | state v5 with v4 migration; Brut Cava seed and curated similar items |
| Scenarios | `apps/simulator-api/src/scenarios.ts` | E2E-004, 007, 009 implemented; none PENDING |
| Customer web | `orders/[id]/substitutions.tsx`, `events/page.tsx`, `events/[id]/page.tsx`, `support/page.tsx`, `support/[id]/page.tsx`, `lib/ticket-text.ts` | approval card, event workspace with checklist and change review, help center |
| Ops web kit | `packages/ops-web/src/views/{orders,events,support}.tsx` | partner "Item unavailable", admin Events and Support pages (`apps/admin-web`) |
| i18n | `packages/i18n/src/locales/{en,es}.ts` | about 190 keys, EN and ES parity enforced by tests |
| Tests | `packages/{domain,api-client}/src/m5.test.ts`, `ops-web.test.tsx`, `tests/e2e/specs/m5-flows.spec.ts` | |
| Docs | ADR-020 | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm format` / `format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm test` | 13/13 tasks pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 28, contracts 6, api-client 35, simulator-api 8 (all 10 scenarios with replay parity), simulator-sdk 6, ops-web 11, customer-web 2, customer-mobile 8, driver-mobile 3 |
| `pnpm build` | 6/6 pass |
| `pnpm test:e2e` | 57 passed: customer-web 32, customer-mobile 2, partners-web 8, professionals-web 4, admin-web 4, driver-mobile 1, **cross-app 6** (3 from M4, 3 new: E2E-004, 007, 009, each ending with replay parity) |

## 4. Screenshots (`docs/screenshots/m5/`, from the cross-app run)

| Moment | File |
|---|---|
| Partner reported Rosé unavailable; the order waits for the customer | `m5-partner-shortage-waiting.png` |
| Customer's open order shows the proposed Brut Cava with the new total | `m5-customer-substitution-proposal.png` |
| Org Admin sees two changes with their impact | `m5-admin-revision-impact.png` |
| Organizer sees the applied change and the conflicted one, ready to re-propose | `m5-organizer-conflict.png` |
| Support resolved with a simulated $10.00 credit | `m5-support-resolved.png` |
| Customer sees the resolution in the help center | `m5-customer-ticket-resolved.png` |

## 5. Demo

```bash
pnpm install
pnpm dev:sim                                  # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web dev            # http://localhost:3000/?sim=http://localhost:4000
pnpm --filter @bp/partners-web dev            # http://localhost:3001/?sim=http://localhost:4000
pnpm --filter @bp/admin-web dev               # http://localhost:3003/events?sim=http://localhost:4000
```

1. Substitution: order Sparkling Rosé in customer-web and open the order. In the Partner Portal accept it and press "Item unavailable" on the Rosé line. The customer's order page shows Brut Cava with the new total; approve or remove.
2. Event change: ask Panther AI for an event, add it to the cart and check out. Open Events → Your events. Propose 40 guests. In admin-web Events (act as Org Admin) approve it; the workspace moves to version 2.
3. Support: in customer-web Help, pick the order and write "A bottle arrived broken". In admin-web Support (act as Support Agent) assign, reply and resolve with a credit. The customer sees each step live.

Scenarios run headless: `POST /v1/sim/scenarios/E2E-004/run` (also 007, 009) with the Org Admin header.

## 6. Known gaps (carried into M5.2–M5.4)

- Customer **mobile** has no substitution, event workspace or help screens yet (M5.2).
- Approved event revisions re-quote the event but do not yet change the partner orders behind it, and a guest-count change alone does not re-estimate drink quantities, so its quote stays the same (M5.2).
- Credits are journal entries only; there is no wallet ledger or customer balance (M5.2).
- Partners and professionals portals do not show event or support views; dispatch has no access by design (M5.3).
- Remaining M5 items: full screen inventory coverage, automated axe and manual assistive-technology pass, observability traces, security test cases, CI hardening, the full traceability matrix and the signed-off demo checklist (M5.4).
- Carried over: RPC bridge instead of the docs/06 REST matrix, demo actor headers instead of sign-in, mobile verified through web exports only, Spanish copy needs native review.

## 7. Next gate

1. Review M5.1 (demo above or screenshots, ADR-020).
2. Then M5.2: customer screen coverage (web and mobile), revision line items into orders, wallet ledger for simulated credits.
