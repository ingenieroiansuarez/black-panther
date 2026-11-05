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

## Design principles
Premium rather than gaudy. Deep black foundation, pink primary identity, restrained gold for luxury accent, generous whitespace, crisp type, rich imagery, responsive layouts, high contrast. Panther is central to brand and AI experience, but should never block tasks or obscure critical data.

## Proposed token seed (requires visual approval)
```
color.bg.canvas = #100C14
color.bg.surface = #1C1521
color.brand.pink = #F28BBD
color.brand.gold = #D4AF37
color.text.primary = #FFF5FA
color.text.secondary = #CBBCC9
color.border.default = #4B3A4A
radius.sm/md/lg/xl = 8/12/20/28px
spacing.base = 4px
```
Use semantic tokens, not direct hex in components. Check WCAG contrast for every text/background combination; gold/pink on dark must be measured and adjusted as needed. Provide light mode only if later approved; dark premium is baseline.

## Component inventory
Buttons (primary/secondary/tertiary/destructive/loading); inputs, password, OTP, phone; address autocomplete/map picker; product card, service card, package card; price and quantity controls; cart line and provider grouping; schedule/calendar and time slots; stepper and event wizard; availability status; modal/drawer/toast; confirmation dialog; status timeline; route map and driver marker; conversation/chat; ticket panel; role switcher; organization selector; data table, filters, chart shells; document uploader; activity log; Panther AI launcher, conversation panel, proposal preview and approval card; skeletons and error/empty/offline states.

## Mascot specification
Original pink panther character, not an imitation of a copyrighted cartoon character. Distinctive premium feline silhouette, confident playful demeanor, consistent eyes/ears/tail, suitable for 2D vector and 3D motion adaptation. Deliver replaceable asset slots: logo mark, app icon, assistant avatar, idle/listening/thinking/success/error/celebration. Final illustration requires explicit design review.

## Motion and accessibility
Motion 120–300ms for standard UI; deliberate celebratory motion with reduced-motion alternative; no flashing; preserve focus; 44x44px mobile tap targets; keyboard operation, semantic labels, screen reader announcements, captions/transcripts for voice, color never sole status cue. i18n all text via message keys, RTL-ready layout where feasible.
