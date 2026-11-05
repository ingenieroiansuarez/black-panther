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

# Architecture Decision Records (proposed; review at M0)
**ADR-001:** TypeScript monorepo with pnpm/Turborepo, Next.js web, Expo mobile, NestJS modular API. Rationale: shared types and faster prototyping. Tradeoff: TS across all services. Status PROPOSED.

**ADR-002:** Modular monolith for production API; bounded contexts and outbox, no microservices initially. Status PROPOSED.

**ADR-003:** Prototype uses server-side multiuser simulator with deterministic event journal, not per-client mock state. Status PROPOSED.

**ADR-004:** Unified cart with checkout saga; partial checkout retains unselected lines; commits idempotent. Status USER-APPROVED BEHAVIOR; implementation PROPOSED.

**ADR-005:** AI as proposal/tool layer with explicit approval for sensitive actions. Status USER-APPROVED BEHAVIOR; implementation PROPOSED.

**ADR-006:** PostgreSQL/PostGIS, Redis/BullMQ, OpenAPI/Zod and adapter interfaces. Status PROPOSED.

**ADR-007:** Original pink-panther mascot and dark luxury design tokens; illustration/hex colors require review. Status USER-APPROVED DIRECTION, ART PENDING.

**ADR-008:** i18n infrastructure English seed, Spanish sample; final launch locale priorities TBD. Status PROPOSED.

## Open decisions (nonblocking for M1)
Brand artwork rights and final mascot illustration; real payment provider; identity provider; maps/routing provider; mobile push vendor; AI provider and speech/image adapters; storage provider; precise retention/SLO policies; production age/eligibility workflow; production external partner onboarding. Record each selection as an ADR, never hardcode assumptions.

## Implementation ADRs (added during M0/M1)

**ADR-009:** Internal workspace packages (`@bp/*`) export TypeScript source directly (`exports: ./src/index.ts`) and are compiled by the consuming app (Next.js `transpilePackages`, Vitest). No separate package build step in the prototype. Rationale: fewer moving parts, instant type feedback. Reversible: add `tsup` builds if a package is published or consumed by Metro/Expo with different needs. Status PROPOSED.

**ADR-010:** Shared components take already-translated strings as props; only apps call the translator. Keeps `ui-web`/`ui-mobile` free of i18n coupling and of hardcoded copy. Status PROPOSED.

**ADR-011:** `ui-mobile` component tests run through `react-native-web` in jsdom (Vitest alias). This verifies behaviour and accessibility props only; on-device screen-reader and emulator smoke tests remain a later gate. Status PROPOSED.

**ADR-012:** M1 customer-web cart and Panther AI responses are client-side demo state backed by deterministic fixtures (`apps/customer-web/src/lib/fixtures.ts`). The cart is mirrored to `sessionStorage` purely for demo continuity and is **not** a system of record; it moves to `simulator-api` in M4 per ADR-003. Status PROPOSED, temporary.

**ADR-013:** Token adjustments for contrast: added `brand.pinkHover` (#F7AFD2), `gold300`, `bg.raised` (#271D2D) and status colors (success/warning/danger/info), and set `text.onBrand` to the canvas color so text on pink/gold buttons passes 4.5:1. Every text/background pair in `contrastPairs` is asserted in tests. Status PROPOSED, needs visual approval with ADR-007.
