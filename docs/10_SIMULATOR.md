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

## Goal
A shared-state, deterministic, multiuser functional twin for all prototypes. It must simulate real domain behavior without production integrations. Running multiple apps/browsers must show consistent state. **Never** use independent localStorage as the system of record.

## Core architecture
`simulator-api` exposes contract-compatible HTTP + WebSocket/SSE. Seeded database, virtual clock, scenario runner, deterministic pseudo-random generator (seed provided), event journal, projections, scenario fault injection. Each simulation run has `simulationId` namespace and resettable snapshot; all mutations go through domain commands. Server-side authorization simulation is enforced by test identities.

## Control API
`POST /v1/sim/reset {scenarioId,seed}`; `POST /v1/sim/clock/advance {minutes}`; `POST /v1/sim/scenarios/{id}/run`; `POST /v1/sim/faults {kind,target,duration}`; `GET /v1/sim/state`; `GET /v1/sim/events?cursor`; `POST /v1/sim/replay {snapshotId,untilEvent}`. Sim endpoints accessible only in dev/test environments and never production.

## Determinism and synchronization
Every command emits ordered event with aggregate version. Replay same seed + commands + clock produces same domain state (exclude nondeterministic trace IDs). Broadcast events after commit; clients reconnect using cursor and refetch authoritative projections. Multi-instance delivery requires durable event log; WebSocket broadcasts alone insufficient.

## Demo actors
Customer A; Guest B; Partner Store 1; Independent Bartender 1; Event Company 1 (Partner Store 3, its portal user); Coastal Sound DJ; Driver A/B; Dispatcher; Support Agent; Org Admin. Test organization membership boundaries and role switching. Use fictional names, test addresses and simulated positions.

## Scenarios
- E2E-001 customer order → partner prep → dispatch → driver pickup → delivery.
- E2E-002 multi-provider combined checkout → split orders and bookings.
- E2E-003 partial checkout → remaining cart lines preserved.
- E2E-004 out-of-stock → AI substitute proposal → explicit approval → recalculation.
- E2E-005 professional manual confirmation and calendar conflict.
- E2E-006 full event wizard/AI → quote → booking → workspace.
- E2E-007 event revision conflict → approval → audit.
- E2E-008 driver reassignment → optimized route version and history.
- E2E-009 AI support → human ticket → authorized resolution.
- E2E-010 injected timeout/duplicate event/payment decline → recovery without duplicate commitments.

## Scenario acceptance
Each scenario includes initial seed, actor permissions, ordered commands, clock advances, expected state snapshots, emitted events and UI assertions for at least two apps. Screenshot/video evidence where possible. Provide UI developer panel to switch actor, reset, advance time and inject faults.
