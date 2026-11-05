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

## Product boundaries
Three integrated universes: **Delivery** (beverages and complements, immediate/scheduled orders), **Services** (bartenders, chefs, DJs, servers, decorators and equipment), **Events** (packages, step-by-step configurator, AI conversational planning, dynamic quote and collaborative event workspace). Customer uses one identity, account, cart, notifications and support center.

## User personas
Guest browsing; customer; driver; merchant staff/manager; independent professional; event-provider staff; event coordinator; support agent; dispatcher; platform administrator; organization administrator. One person can hold multiple roles with organization-scoped membership.

## Brand and experience
Deep black surfaces, pink panther protagonist, pink and gold accents; sophisticated, playful, context-sensitive assistant. Home combines personalized recommendations, traditional categories and three direct entrances. No finalized mascot illustration has been supplied: use a replaceable placeholder asset and do not claim a final logo.

## Non-goals for prototype
Live alcohol sales, real card capture, live payouts, legal compliance certification, production AI autonomous purchases, actual driver GPS collection without consent, real vendor onboarding. Use explicit simulation labels.
