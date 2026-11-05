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

## Document ownership and precedence
Product decisions in `01_PRODUCT_VISION` and `02_REQUIREMENTS` are approved user requirements. ADRs are provisional technical decisions. `contracts/openapi.yaml` is a seed interface specification, **not** a complete API: expand it before building real backend. Screen inventory is a planning baseline, not pixel-perfect design. If contradictions arise, log them and request targeted approval.

## Acceptance gates
G0 docs/ADRs reviewed; G1 design tokens + components; G2 customer web/mobile prototype; G3 other portals and driver; G4 synchronized simulator and ten scenarios; G5 hardening + prototype acceptance; G6 production backend planning and implementation separately authorized.

## Traceability
Requirements have `REQ-*` IDs; screens `SCR-*`; scenarios `E2E-*`; API operations stable `operationId`; states in `05_STATE_MACHINES`; test cases reference requirement and scenario IDs. Maintain a traceability matrix as implementation proceeds.
