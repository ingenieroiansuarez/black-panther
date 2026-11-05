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

## FLOW-001: guest -> purchase
Launch → browse categories or search → product details → add to cart → checkout prompt for authentication → address selection → provider grouping → select all or subset → simulated payment method → confirm → order center → tracking → delivery confirmation. Variants: out of stock, payment decline, permission denied, partial commit, cancellation request.

## FLOW-002: event package
Events → package gallery → select template → date, venue, guests → modify food/drinks/staff/equipment → dynamic quote → availability check → confirmation mode (auto/manual) → simulated checkout → event workspace → task timeline → live event → completion.

## FLOW-003: AI event planner
Panther assistant receives typed/voice/photo request → extracts structured EventDraft → asks missing critical details → invokes catalog and availability tools → drafts items and quote → displays assumptions → user approves changes → event workspace. Tool failure => graceful fallback to manual wizard.

## FLOW-004: service booking
Service search → professional detail/reviews/calendar → choose duration/team/equipment → request → auto confirm or pending professional acceptance → customer notification → professional check-in → complete.

## FLOW-005: delivery coordination
Partner accepts order → dispatcher sees queue → optimization proposes route → dispatcher approves/overrides → driver receives assignment → pickup evidence → route tracking → delivery evidence → status update across customer, partner, driver and admin.

## FLOW-006: event revision
Organizer edits LIVE event → create proposed revision against current version → impact analysis (time/resources/quote) → approvers review → approved version applied atomically → notifications to affected providers → audit timeline. Conflict => rebase UI.

## FLOW-007: support escalation
Customer opens order help → Panther AI gathers context → tool suggests resolution but cannot issue irreversible action without authorization → escalation ticket → human sees scoped timeline → action recorded → resolution and feedback.
