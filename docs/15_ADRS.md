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

## Implementation ADRs (added during M2)

**ADR-012 update:** Superseded by ADR-015. Cart, checkout, orders and event drafts now live behind the `CustomerApi` mock; `sessionStorage` only persists that mock's state for demo continuity on web.

**ADR-014:** Runtime contracts live in `@bp/contracts` as Zod schemas that mirror `contracts/openapi.yaml`. A parity test fails if a schema and its OpenAPI component drift (property names, required fields, enums). Every mock response is parsed through its schema before it reaches a screen. Rationale: one source of types for web, mobile and the future simulator; contract errors surface in tests, not in the UI. Reversible: generate Zod from OpenAPI later if the spec becomes the only source. Status PROPOSED.

**ADR-015:** Web and mobile talk to a single `CustomerApi` interface (`@bp/api-client`). M2 ships `createMockApi`: deterministic seed and ids, simulated latency, idempotency keys on create/confirm, all-or-nothing state on any error, fault injection (`NEXT_REQUEST_TIMEOUT`, `STOCK_DROP`) and virtual provider steps (`sim.advanceOrders`). Business rules (cart, partial checkout, order lifecycle, event estimator, prompt parser) are pure functions in `@bp/domain`, so the M4 `simulator-api` can reuse them server-side. M4 replaces the mock with an HTTP client behind the same interface; no screen changes are expected. A "fail next request" fault is claimed when the request starts, so calls already in flight cannot consume it. Status PROPOSED, temporary.

**ADR-016:** `apps/customer-mobile` is an Expo SDK 54 app (React Native 0.81, React 19.1) with a small in-app stack/tab navigator instead of Expo Router, to keep M2 dependencies minimal. Verification in this environment: (a) Vitest renders the whole app through `react-native-web` and drives the M2 flows; (b) `pnpm build` runs `expo export --platform web` (the real Metro bundle) and Playwright drives it at iPhone 14 size. Native iOS/Android builds, device screen readers and Expo Go/dev-client runs are a later gate. Date/time entry uses a validated text field (`YYYY-MM-DD HH:mm`, San Diego time) until a native picker is chosen. `ui-mobile` dev dependencies are pinned to the app's React/RN versions so only one React copy is bundled. Reversible: adopt Expo Router or React Navigation when deep links and native stacks are needed. Status PROPOSED.

## Implementation ADRs (added during M3)

**ADR-017:** Operations surfaces share the M2 mock world through `MockApi.ops(actorId)`: one facade per demo actor (docs/10 "Demo actors"), all over the same in-memory state. Authorization (`ROLE_ACTIONS` plus organization scope for partner staff and professionals), optimistic concurrency (`expectedVersion` → `VERSION_CONFLICT`), state-machine guards and the append-only audit journal (docs/05 event shape, monotonic `sequence`, correlation id per command) all run in the adapter, never only in the UI. Each portal (partners-web, professionals-web, admin-web, driver-mobile) still holds its **own** simulated world in M3 (web: `sessionStorage` per portal; mobile: in memory), so actions in one app are not yet visible in another. To show the cross-app storyboard inside any single app, the clearly labelled simulation console runs "other actors' next step" (`stepOtherActors`), which acts through each other actor's own authorized facade, so the same rules apply as if a person had pressed the button in another app. The simulation console acts as Org Admin (`sim.control`). M4 replaces the per-portal world with the shared `simulator-api` (ADR-003) behind the same interfaces, which makes cross-app state real. Reversible and temporary. Status PROPOSED.

**ADR-018:** Partners, Professionals and Control Center portals are thin Next.js 15 apps over a shared `@bp/ops-web` kit (provider, actor switcher, simulation console, views, styles) because the three portals share layout, states and most components; app-specific screens can move into each app as they diverge. A delivery carries a minimal job snapshot (`dropoff` street/city/ZIP and notes, `itemCount`) so drivers never need order or customer read access. Status PROPOSED.
