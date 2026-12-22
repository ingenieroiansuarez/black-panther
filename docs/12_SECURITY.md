# Black Panther — Engineering Handoff V1

**Status:** Approved for prototype implementation, NOT production launch. **Target market:** San Diego, California. **Product:** premium beverage delivery, professional services and full-service private events. **Brand:** Black Panther; central character is a **pink panther**, with deep black, pink and gold visual identity. **Language:** English first with extensible i18n; no hardcoded copy. **Scope exclusion:** budgets, business-model decisions, legal conclusions and supplier sourcing. Integrations that depend on operational approvals must be abstracted behind policies and adapters.

## Non-negotiable engineering principles
- Design system before product interfaces; high-fidelity interactive prototypes before production backend.
- One identity, scoped multi-role permissions, multi-organization support.
- Unified cart supports product, service, rental, package and custom quote lines; combined and partial checkout.
- AI suggests and drafts; deterministic domain services validate; user approves sensitive actions and substitutions.
- Simulated multi-user cross-app interactions must use shared server-side state, virtual clock, deterministic seeds and event replay.
- All domain commands must be authorized, idempotent where applicable, validated and auditable.
- Define states, invariants, concurrency and failure paths; never assume happy path only.
- Mobile-first customer UX, accessible responsive web portals; no fake 'working' controls.
- Prototype payments, wallet and age verification are simulated, never real transfers or collection of sensitive identity documents.

## Security architecture
OIDC-compatible identity adapters; short-lived tokens, refresh rotation and secure sessions; org-scoped RBAC plus resource ownership/attribute checks; server-side permission enforcement; rate limiting, abuse controls, CSRF protection for cookie sessions, CORS allowlist, secrets manager and dependency scanning. Audit privileged changes with actor, scope, timestamp and correlation ID.

## Privacy and sensitive domains
No real payment card data in prototype. Wallet simulation uses double-entry ledger; never mutable balance-only design. Do not capture real government ID in demos. Age/eligibility verification must be a replaceable policy+verification adapter and is a production blocker until jurisdictional requirements are validated. Location requires permission, precision minimization, retention controls and clear consent. Chat/docs must enforce ACLs and virus scanning for real uploads.

## Reliability
Idempotency keys on checkout/commit/refund; optimistic concurrency; transaction/outbox; event dedupe; bounded retries with DLQ; timeouts/circuit breakers on third-party adapters; health checks and graceful degradation. WebSocket reconnect + replay cursor.

## Observability
Structured JSON logs with correlation IDs; distributed traces for checkout, booking, dispatch, AI; metrics for transitions, errors, retries, queue lag and tool latency; alert thresholds set during production SLO planning. Avoid PII and prompt content in logs by default. Implemented in M6.7c2 (ADR-034): OpenTelemetry spans and metrics per route template and flow, live-feed retries, dead letters and queue lag; export over OTLP when a collector is configured; `GET /v1/admin/metrics` for platform roles.

## Threat model seeds
Cross-tenant access, role escalation, fake driver GPS, duplicate payment webhooks, inventory oversell, double-booking, AI prompt injection, forged approval, stale event version, replay attacks, chat/document leakage, admin misuse, abuse of simulation endpoints. Add STRIDE table before production.

## STRIDE table (M6.7c1)

Each threat seed above, the STRIDE class it belongs to, what defends against it in the API today and the test that shows it. "Gap" is what must change before real people, money or data use the system. Tests are in `apps/api/src` unless named otherwise; ADRs are in `docs/15_ADRS.md`.

| Threat | STRIDE | Defense now | Evidence | Gap before production |
|---|---|---|---|---|
| Forged or stolen session | Spoofing | Opaque bearer tokens checked on every request; missing, forged, signed-out and expired tokens are `AUTH_REQUIRED`; tokens stored as digests | `identity/identity.test.ts` "requires a live bearer token" | Real sign-in vendor behind `AuthAdapter` (ADR-028 §3); refresh rotation; HttpOnly cookie or secure store |
| Anyone with the demo link acting as any demo person | Spoofing | `DEMO_ACCESS_CODE` gates the development sign-in, constant-time check; `NODE_ENV=production` refuses the development sign-in, seed and simulation | `identity/identity.test.ts` "a public demo (ADR-030)", "deployment configuration" | The code is one shared secret; real sign-in replaces it |
| Guessing the access code or flooding the API | Denial of service, Spoofing | Per-address limits on all requests and on sign-in, every path spelling counted; `TRUST_PROXY` so the proxy's address is not shared | `identity/identity.test.ts` rate-limit cases | Counts are per instance: on Vercel each function instance counts alone, so the real ceiling is the limit times the instances. A shared store (database or edge firewall) before real users |
| Role escalation | Elevation of privilege | Every route checks `can(actor, permission)` server side; the role matrix is tested for every demo actor | `security.test.ts` "role escalation and tenant isolation" (7 cases) | None known |
| Cross-tenant access | Information disclosure, Tampering | Queries scoped by the caller's user or organization; a provider sees only orders, bookings and events it is part of | `security.test.ts`; `commerce/commerce.test.ts` "a customer never sees another customer's orders"; `events/events.test.ts` "a provider only those it has an order on"; `support/support.test.ts` "a customer's tickets and orders are their own" | Row-level security in PostgreSQL as a second layer |
| Live-stream leakage | Information disclosure | Each event's audience is resolved from the records it is about; customers hear stock changes only as "availability changed", never the count | `platform/stream.test.ts` "each person hears only about their own records", "a stock level keeps its own audience" | None known |
| Chat and document leakage | Information disclosure | Customer, agent and organizer text stays in its own tables, out of the outbox, journal and audit log; providers cannot read the events team's chat | `support/support.test.ts` "keeps customer and agent text out of the outbox"; `events/events.test.ts` "providers cannot read it"; `events/revisions.test.ts` "keeps the organizer's note out of the journal" | Virus scanning and ACLs for real uploads (none exist yet) |
| Inventory oversell | Tampering | Stock reserved in the checkout transaction with row locks; stock never negative | `commerce/commerce.test.ts` "two customers racing for the last units"; `fulfillment/substitutions.test.ts` "two answers at once: one wins, the stock is taken once" | None known |
| Double-booking | Tampering | A professional cannot confirm two bookings over the same hours; concurrent checkouts get one slot each | `fulfillment/fulfillment.test.ts` "can't confirm two bookings over the same hours"; `commerce/commerce.test.ts` "two checkouts booking the same providers at once" | None known |
| Stale event version, lost update | Tampering | Optimistic `version` on every changing record; a stale write is `VERSION_CONFLICT` and changes nothing | `platform/concurrency.test.ts`; `catalog/catalog.test.ts` "refused when stale"; `events/revisions.test.ts` "two approvals racing" | None known |
| Replay, duplicate payment or webhook | Tampering, Repudiation | Idempotency keys on checkout, commit and refund, per actor, replaying the stored answer; concurrent duplicates run once. Payments are simulated, so there are no provider webhooks yet | `platform/idempotency.test.ts` (8 cases); `support/support.test.ts` "two credits on the same order racing never exceed the order total" | Signed, deduplicated webhooks when a real payment adapter arrives |
| Forged approval (substitution, event change) | Spoofing, Tampering | Only the order's customer answers a substitution and only the platform admin decides an event change, checked server side against the record's owner and version | `fulfillment/substitutions.test.ts`; `security.test.ts` events case; `events/revisions.test.ts` | None known |
| Fake driver GPS | Tampering | Not exposed: delivery progress is simulated and the API takes no driver coordinates | n/a | Signed, rate-checked location updates with plausibility checks when real tracking arrives |
| AI prompt injection | Tampering, Elevation of privilege | Panther AI is a deterministic rule-based stand-in with no tools; it only drafts, deterministic services validate, and the customer approves before anything is bought | `events/events.test.ts` "Panther AI's stand-in drafts from a prompt" | Tool allowlist, output validation and prompt-content redaction when a real model is connected (its own gate) |
| Admin misuse | Repudiation, Elevation of privilege | Privileged changes are audited with actor, scope, time and correlation id; the platform can hide a provider's listing but never set its price | `commerce/commerce.test.ts` "every confirmed checkout is audited"; `notifications/notifications.test.ts` "credits each command to whoever ran it"; `security.test.ts` "can hide a provider's listing but never set its price" | Audit log export and alerting on privileged actions |
| Abuse of simulation endpoints | Tampering, Denial of service | `/v1/sim` needs `sim.control`; refused entirely with `NODE_ENV=production`; the public demo sits behind the access code | `simulation/simulation.test.ts` "belongs to sim.control"; `identity/identity.test.ts` "deployment configuration" | Never enabled in production |
| Error messages leaking internals | Information disclosure | Errors use the docs/06 envelope; unexpected errors answer a generic message with a correlation id; logs carry ids and error names, never personal data | `security.test.ts` "an error never echoes internals" | None known |
| Live updates stopping for everyone | Denial of service | Bounded retries: an event whose audience cannot be worked out is retried, then set aside as a dead letter so the stream moves on; one failing stream cannot stop the others | `platform/event-hub.test.ts` "dead letters" cases | Alerting on dead letters |
