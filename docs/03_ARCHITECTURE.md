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

## Architectural style
TypeScript pnpm/Turborepo monorepo. Next.js web apps, React Native/Expo mobile apps, NestJS modular monolith for eventual production API. Prototype uses separate NestJS simulator-api backed by persistent state (PostgreSQL preferred; SQLite only for local single-process tests), Redis event transport if multi-instance, WebSockets/SSE to clients. PostgreSQL + PostGIS, Redis/BullMQ, S3-compatible storage and OpenTelemetry when production services are introduced.

## Bounded contexts
Identity/Organizations; Discovery/Catalog; Inventory/Availability; Cart/Checkout; Orders/Fulfillment; Booking/Calendar; Events/Workspace; Dispatch/Routing; Payment/Wallet Ledger; Messaging/Support; AI Orchestration; Notifications; Analytics/Audit; Policy Engine. Cross-context references by IDs and domain events, not shared mutable tables.

## Dependency rules
Apps → typed API clients → contract layer → domain service; domain must not import web or infrastructure. Adapters own maps, payments, AI, SMS/email, storage and location. Avoid direct UI writes to simulator state. Transactional outbox for durable events; idempotent consumers with dedupe keys and sequence numbers. Do not use Redis Pub/Sub as sole durable event source.

## Consistency
Strong transactional consistency for reservation holds, wallet ledger and order creation; eventual consistency for projections, notifications and search. Use explicit sagas/compensations for checkout across providers. Optimistic concurrency `version` for event revisions and bookings. Tenant isolation enforced in server queries.

## Geospatial
Store point geometry/geography and spatial indexes in PostGIS; geocoding and routing via adapter. Mock coordinates must be clearly fictional/test fixtures. Route optimization is a replaceable strategy with manual override and audit.

## Delivery architecture
Preview environments for PRs, CI typecheck/lint/unit/contract/E2E; infrastructure-as-code after prototype validation. Secret injection via environment, no committed tokens.
