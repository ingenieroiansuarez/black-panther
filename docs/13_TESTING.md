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

## Quality gates
CI on every PR: formatting, lint, typecheck, dependency audit, unit tests, contract schema validation, API tests, Playwright E2E, accessibility scans, build. Mobile smoke tests on supported emulator/device matrix at milestone gates. Block merge on failures; artifacts include traces/screenshots and test reports.

## Test pyramid
Unit: pricing arithmetic in minor units, state guards, role checks, availability, route strategy, revisions. Integration: transaction/outbox, idempotency, reservation locking, ledger balancing, permission-scoped queries. Contract: OpenAPI examples and simulator parity. E2E: E2E-001..010 multi-role, multiple browser contexts. Nonfunctional: keyboard navigation, screen readers/manual audit, reduced motion, responsive viewport, offline/reconnect, injection and tenant isolation.

## Determinism criteria
Given same seed and clock advances, replay produces same ordered domain transitions and projections. Duplicate commands/events must not duplicate bookings/orders. Simulate race between two customers booking same resource; at most capacity may confirm.

## Definition of done
All acceptance cases linked to REQ ID; UI state coverage; no dead buttons; tested error paths; accessible labels; no hardcoded UI strings; screenshots/recordings of key flows; docs and ADR updated; commands and exact pass/fail counts reported. Do not report '100% coverage' unless measured.

## Suggested commands
`pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:contract`, `pnpm test:e2e`, `pnpm build`. Add scripts during scaffold; do not pretend they exist beforehand.
