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

## Implementation roadmap (gated, not time/budget based)
**M0 — Repository & specification baseline:** validate folder structure, ADRs, seed OpenAPI, screen inventory, traceability; approval of brand placeholder and tokens.
**M1 — Panther UI:** semantic tokens, typography, web/mobile component primitives, mascot slots, accessibility, animation, Storybook or equivalent, i18n; visual review.
**M2 — Customer vertical slice:** customer web and mobile flows for browse/cart/checkout/order tracking + event wizard/AI shell; high-fidelity mock data; screenshots and Playwright smoke.
**M3 — Operations interfaces:** Driver, Partners, Professionals, Control Center with key states and responsive screens.
**M4 — Simulator:** persistent shared state, clock, seeds, event log, actor switcher, cross-app realtime, E2E-001..010; replay parity.
**M5 — Prototype hardening:** full flows, errors, accessibility, observability, CI/CD, security checks, UX signoff; freeze public contracts.
**M6 — Real backend:** only after explicit authorization, implement domain modules incrementally behind contract-compatible adapters; real external providers remain separately gated.

## Required milestone report
`scope`, `files changed`, `decisions/ADRs`, `commands executed`, `tests/results`, `screenshots/demo`, `known gaps`, `acceptance evidence`, `next milestone proposal`. Do not jump to M6 before M5 acceptance.
