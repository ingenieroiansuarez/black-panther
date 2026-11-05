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

## Reading order
1. `CLAUDE.md` and `docs/00_MASTER_INDEX.md`
2. `docs/01_PRODUCT_VISION.md` → `docs/02_REQUIREMENTS.md`
3. `docs/03_ARCHITECTURE.md` → `docs/04_DOMAIN_MODEL.md` → `docs/05_STATE_MACHINES.md`
4. `docs/06_API_CONTRACTS.md` and `contracts/openapi.yaml`
5. `docs/07_SCREEN_INVENTORY.md`, `docs/08_DESIGN_SYSTEM.md`, `docs/09_USER_FLOWS.md`
6. `docs/10_SIMULATOR.md`, `docs/11_AI_ARCHITECTURE.md`, `docs/12_SECURITY.md`, `docs/13_TESTING.md`, `docs/14_ROADMAP.md`, `docs/15_ADRS.md`
7. `PROMPTS/01_CLAUDE_START.md`

**Deliverable definition:** The first execution should implement only Foundation milestone and a reviewable customer app vertical slice, while keeping all other applications specified.
