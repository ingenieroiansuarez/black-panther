# Traceability matrix (M5.4)

Every requirement in `docs/02_REQUIREMENTS.md`, mapped to the screens that show it, the contract schemas that carry it, the `docs/10` scenarios that exercise it and the tests that prove it. It expands `docs/16_TRACEABILITY_SEED.md`.

**Status** is one of:
- **Met**: the acceptance criterion is implemented and tested, within prototype limits.
- **Partial**: what is built is tested, and the column "Not built" says what is missing and why.

No requirement is marked Met without a test that runs in CI.

Test locations are abbreviated:
- `api:` is `packages/api-client/src/`.
- `dom:` is `packages/domain/src/`.
- `sim:` is `apps/simulator-api/src/`.
- `x:` is the cross-app suite `tests/e2e/specs/`.
- `<app>/e2e` is that app's own Playwright suite.

All ten scenarios E2E-001..010 run on the shared simulator with replay parity. The evidence is `sim:server.test.ts` "runs every available docs/10 scenario" and `x:m53b-flows` "the scenario runner…".

| Req | Acceptance (docs/02) | Screens | Contracts | Scenarios | Tests | Status | Not built |
|---|---|---|---|---|---|---|---|
| REQ-IAM-01 | All entry points render; auth flows mockable; guest gated at checkout | SCR-CW-036, SCR-CW-041 | `Actor` | — | `customer-web/e2e/smoke` "every entry point navigates to a real page"; `sim:security.test` "refuses requests without a known demo actor" | Partial | Email, phone, Google and Apple sign-in screens. Identity is a demo actor by design (ADR-019 §6). Real sign-in is an M6 decision. |
| REQ-IAM-02 | Scoped access; role switch; denied operations tested | SCR-CW-041, SCR-AD-019..021, SCR-AD-038, SCR-PA team, SCR-PR team | `Actor`, `Role`, `ErrorEnvelope` | E2E-001 | `dom:ops.test`; `sim:security.test` (role escalation matrix over every ops, customer and simulation method; tenant isolation); `api:m53b.test`; `ops-web/admin-views.test` permission-gated buttons; `partners-web/e2e/smoke` "each partner only sees its own orders"; `admin-web/e2e/smoke` "support agent sees dispatch read-only" | Met | Invitations and role changes wait for real identity (ADR-023). |
| REQ-LOC-01 | Saved address CRUD and permission-denied fallback | SCR-CW-037, checkout address step | `Address` | E2E-002, E2E-003 | `customer-web/e2e/m52` "profile, addresses, wallet…"; `api:mock.test` "validates scheduled windows and addresses" | Partial | GPS and the map picker. There is no map provider (ADR-021 §5), so the address form is the fallback. |
| REQ-CAT-01 | Browse, search, filter and detail with variant availability | SCR-CW-002..008, SCR-CM catalog, SCR-PA catalog, SCR-AD-018 | `CatalogItem`, `Provider` | E2E-001, E2E-002 | `customer-web/e2e/m52` "search with filters…"; `customer-web/e2e/flows` "item detail shows availability…"; `customer-web/e2e/smoke` "out-of-stock products show a status…"; `x:m53a-flows`, `x:m53b-flows` (reprice, hide, moderate) | Met | |
| REQ-CART-01 | Mixed line types and provider grouping | SCR-CW-015, SCR-CM-017 | `Cart`, `CartLine` | E2E-002 | `api:mock.test` "E2E-002: combined multi-provider checkout…"; `customer-web/e2e/smoke` "add to cart…", "demo cart survives a page reload" | Met | |
| REQ-CHK-01 | Selected lines committed, unselected retained; idempotent retry | SCR-CW-017, SCR-CM-019 | `CheckoutSession`, `CreateCheckoutSession`, `ConfirmCheckout` | E2E-002, E2E-003, E2E-010 | `api:mock.test` "E2E-003: partial checkout…retries never duplicate orders"; `sim:server.test` "dedupes repeated requests by Idempotency-Key"; `x:shared-world` "a lost checkout response is retried with the same key"; `customer-web/e2e/flows` "FLOW-001 / E2E-003" | Met | |
| REQ-SUB-01 | No silent substitution; quote recalculated | SCR-CW-025, SCR-CM-027, SCR-PA order detail | `Substitution` | E2E-004 | `x:m5-flows` "E2E-004: partner reports a short item…"; `api:m5.test`; `api:m53.test` (hidden listing never offered) | Met | |
| REQ-PAY-01 | Simulated adapters; no real charges | Checkout payment step, SCR-CW-038 wallet | `PaymentMethod`, `Wallet`, `WalletEntry` | E2E-010 | `customer-web/e2e/flows` "E2E-010: declined payment changes nothing…"; `x:m52-flows` "a support credit lands in the wallet…"; `customer-web/e2e/m52` "an empty demo wallet is refused…" | Partial | Apple Pay, Google Pay and coupons are not simulated. Card, decline and wallet adapters are. Real payments are out of scope for the prototype. |
| REQ-ORD-01 | State-gated actions and audit trail | SCR-CW-020..024, SCR-PA orders, SCR-AD-003/004 | `Order`, `OrderTransition`, `OrderTracking`, `AuditEvent` | E2E-001 | `customer-web/e2e/flows` "order cancellation is state-gated…"; `partners-web/e2e/m53a` "order detail shows its history"; `admin-web/e2e/smoke` "…in the journal"; `dom:domain.test` | Met | |
| REQ-DRV-01 | Reassign, route updates, evidence and failures | SCR-DR-002..020, SCR-AD-005..009 | `Delivery`, `Assignment`, `DeliveryEvidence` | E2E-001, E2E-008 | `driver-mobile/e2e/smoke` "offer → pickup → …delivered"; `x:shared-world` "…one order move to delivered, live"; `sim:security.test` "a driver cannot take a delivery offered to another driver"; `api:ops.test` | Partial | Route optimization and the live map (ADR-021 §5). Reassignment, evidence and failures are built and tested. |
| REQ-PRO-01 | Hybrid auto/manual confirmation; conflict detection | SCR-PR-001..012 | `Booking` | E2E-005 | `professionals-web/e2e/smoke` "manual confirmation, double-booking refusal…", "an unanswered request expires…"; `professionals-web/e2e/m53a` | Partial | Equipment resources (SCR-PR-012). Profile, calendar, team and check-in are built. |
| REQ-EVT-01 | Shared EventDraft canonical representation | SCR-CW-027..029, SCR-CM wizard, SCR-CW AI | `EventDraft`, `EventDraftItem` | E2E-006 | `customer-web/e2e/flows` "FLOW-002 / E2E-006", "FLOW-003: AI draft → explicit approval…"; `customer-mobile/e2e/smoke` "package wizard quote and AI draft"; `api:mock.test` "E2E-006 (API part)" | Met | |
| REQ-EVT-02 | Versioned proposals, approvals, concurrency checks | SCR-CW-030..033, SCR-AD-011..014, SCR-PA/PR events | `EventRecord`, `EventRevision`, `EventTask`, `TimelineEntry`, `EventMessage` | E2E-007 | `x:m5-flows` "E2E-007: two changes on one version…"; `x:m52-flows` "an approved item change…chat live"; `sim:security.test` "only the Org Admin decides an event change" | Met | |
| REQ-COM-01 | Context-linked threads and permission boundaries | SCR-CW-034/035, SCR-AD-022..025, notifications in every portal | `SupportTicket`, `TicketMessage`, `Notification`, `NotificationFeed` | E2E-009 | `x:m5-flows` "E2E-009…"; `x:m53b-flows` "a help request reaches support's notifications live"; `sim:security.test` "support work needs the ticket roles…"; `x:security` (markup renders as text) | Met | |
| REQ-AI-01 | Typed tool calls, confirm gates, fallback, traceability | SCR-CW AI, support triage | `EventDraft`, `SupportTicket.ai` | E2E-006, E2E-009 | `customer-web/e2e/smoke` "Panther AI validates input and drafts a proposal without touching the cart"; `sim:security.test` "an injected instruction in an event prompt changes nothing…" | Partial | Multimodal input and a real model. The prototype AI is deterministic parsing behind the same confirm gates (ADR-005). |
| REQ-ADM-01 | Map, alerts, queue, metrics, manual intervention | SCR-AD-001..038 | `Delivery`, `AuditEvent`, `Actor` | E2E-001, E2E-008 | `admin-web/e2e/m53b` (both tests); `admin-web/e2e/smoke`; `ops-web/admin-views.test` | Partial | The live operations map (AD-002). Alerts, queue, metrics and manual intervention are built. |
| REQ-SIM-01 | Seed, virtual time, replay, cross-app events | SCR-AD-026..030 | `/v1/sim/*` in `contracts/openapi.yaml` | E2E-001..010 | `sim:server.test` (persistence, replay, faults, SSE, scenarios); `x:shared-world`; `simulator-sdk/sdk.test` | Met | |
| REQ-NFR-01 | Quality gates automated and evidenced | all | `ErrorEnvelope` | — | CI (`.github/workflows/ci.yml`): format, lint, typecheck, dependency audit, unit, contract (`sim:contract.test`, `contracts/openapi-parity.test`), security (`sim:security.test`), build, Playwright and axe (`x:a11y`); traces (`sim:server.test` "traces every call…") | Met | A manual screen-reader pass is still owed (see `docs/18_DEMO_CHECKLIST.md`). |
| REQ-I18N-01 | English seed + sample Spanish; no hardcoded copy | all | — | — | `i18n/i18n.test` (EN/ES key parity); `customer-web/e2e/smoke` "language switch to Spanish changes copy" | Met | The Spanish copy needs a native review. |

## Threat model coverage (docs/12 "Threat model seeds")

| Threat | Test |
|---|---|
| Cross-tenant access | `sim:security.test` "a partner cannot see or move another partner's order", "a driver cannot take a delivery offered to another driver"; `partners-web/e2e/smoke` |
| Role escalation | `sim:security.test` "a customer reaches no operations data or command", "staff can never act through the customer endpoints" |
| Fake driver GPS | Not applicable: there is no GPS in the prototype (ADR-021 §5) |
| Duplicate payment webhooks, replay attacks | `sim:server.test` "dedupes repeated requests…"; `sim:security.test` "an Idempotency-Key never replays another actor's response" |
| Inventory oversell, double-booking | `api:mock.test` "stock drops mid-checkout…"; `professionals-web/e2e/smoke` "double-booking refusal" |
| AI prompt injection | `sim:security.test` "an injected instruction in an event prompt changes nothing…" |
| Forged approval | `sim:security.test` "only the Org Admin decides an event change…" |
| Stale event version | `x:m5-flows` "E2E-007…"; `sim:security.test` "…a stale version is refused" |
| Chat and document leakage | `sim:security.test` "support work needs the ticket roles"; `api:m53.test` (providers get FORBIDDEN_SCOPE on the organizer's chat) |
| Admin misuse | Every admin command is journaled (`admin-web/e2e/smoke`); catalog moderation cannot set prices (`api:m53b.test`) |
| Abuse of simulation endpoints | `sim:security.test` "only the Org Admin changes the simulation…", "validates control API input…", "refuses to run in production" |
| Injection and escaping | `sim:security.test` "rejects prototype keys, deep nesting and odd shapes…", "stores markup…as bounded plain text"; `x:security` |
| PII in logs and traces | `sim:server.test` "traces every call…never personal data" |
