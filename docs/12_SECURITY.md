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
Structured JSON logs with correlation IDs; distributed traces for checkout, booking, dispatch, AI; metrics for transitions, errors, retries, queue lag and tool latency; alert thresholds set during production SLO planning. Avoid PII and prompt content in logs by default.

## Threat model seeds
Cross-tenant access, role escalation, fake driver GPS, duplicate payment webhooks, inventory oversell, double-booking, AI prompt injection, forged approval, stale event version, replay attacks, chat/document leakage, admin misuse, abuse of simulation endpoints. Add STRIDE table before production.
