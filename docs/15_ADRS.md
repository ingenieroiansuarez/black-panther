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

**ADR-017:** Operations surfaces share the M2 mock world through `MockApi.ops(actorId)`: one facade per demo actor (docs/10 "Demo actors"), all over the same in-memory state. Authorization (`ROLE_ACTIONS` plus organization scope for partner staff and professionals), optimistic concurrency (`expectedVersion` → `VERSION_CONFLICT`), state-machine guards and the append-only audit journal (docs/05 event shape, monotonic `sequence`, correlation id per command) all run in the adapter, never only in the UI. Each portal (partners-web, professionals-web, admin-web, driver-mobile) still holds its **own** simulated world in M3 (web: `sessionStorage` per portal; mobile: in memory), so actions in one app are not yet visible in another. To show the cross-app storyboard inside any single app, the clearly labelled simulation console runs "other actors' next step" (`stepOtherActors`), which acts through each other actor's own authorized facade, so the same rules apply as if a person had pressed the button in another app. The simulation console acts as Org Admin (`sim.control`). M4 replaces the per-portal world with the shared `simulator-api` (ADR-003) behind the same interfaces, which makes cross-app state real. Reversible and temporary. Status SUPERSEDED in part by ADR-019: the console and facades stay, but with `?sim=` or a build-time simulator URL every portal now talks to the shared world.

**ADR-018:** Partners, Professionals and Control Center portals are thin Next.js 15 apps over a shared `@bp/ops-web` kit (provider, actor switcher, simulation console, views, styles) because the three portals share layout, states and most components; app-specific screens can move into each app as they diverge. A delivery carries a minimal job snapshot (`dropoff` street/city/ZIP and notes, `itemCount`) so drivers never need order or customer read access. Status PROPOSED.

## Implementation ADRs (added during M4)

**ADR-019:** `apps/simulator-api` is the shared simulated world (ADR-003, docs/10). Choices, all reversible:
(1) **Runtime and storage.** Plain Node `http` plus `node:sqlite` (Node ≥ 22.13, no flag), one file per environment (`SIM_DB`, default `.data/simulator.sqlite`). docs/03 prefers a NestJS simulator on PostgreSQL and allows SQLite for local single-process use; the prototype is single-process, so SQLite keeps setup at zero. The `Store` class is the only storage seam, so moving to PostgreSQL changes one file. NestJS is deferred to the production API milestone.
(2) **One engine.** The server runs the same `createMockApi` engine the apps used in M2/M3, so rules, authorization, versions and the audit journal are identical in both modes. Commands are serialized per world, and each state change commits the snapshot, the command log entry and the idempotency record in one transaction.
(3) **Transport.** `POST /v1/rpc {facet, method, args}` mirrors the `MockApi` surface with a method allowlist checked at compile time (`packages/api-client/src/rpc.ts`). This is a prototype bridge, not the docs/06 REST resource matrix; contract endpoints are still the `contracts/openapi.yaml` target and are built with the production API.
(4) **Determinism.** Each world has a seed, a generation and a virtual clock (`wall`, or `frozen` for scenarios). Every state-changing command is logged with the time the engine saw; reads are logged only when they consume a pending fault. Replay rebuilds from the seed and re-runs the log at those times, and `stateHash` (SHA-256 of state without correlation ids) must match the live world. Replay takes `untilCommand` rather than docs/10 `snapshotId/untilEvent`: one command can emit several events, so the command is the unit that reproduces state. Faults take `kind` only (`NEXT_REQUEST_TIMEOUT`, `STOCK_DROP`), not `target/duration`.
(5) **Realtime.** SSE (`/v1/events/stream`), not WebSocket: one-way notices are enough and reconnect is built into `EventSource`. Everyone gets bare `change` notices and refetches its own permission-scoped projections; full `domain` events go only to roles with `audit.read`, so no tenant learns about another's records through the stream.
(6) **Identity.** `X-Demo-Actor` is a demo actor id, authorized on the server for every command. It stands in for sign-in and is never a production auth scheme.
(7) **Switching apps to the shared world.** `@bp/simulator-sdk` implements the same `MockApi` over HTTP. A tab opts in with `?sim=<origin>` (localhost or 127.0.0.1 only, remembered in `sessionStorage`) or a build-time `NEXT_PUBLIC_SIM_API_URL` / `EXPO_PUBLIC_SIM_API_URL`; without either, apps keep their in-app world so per-app demos and tests still work offline. CORS on the server allows local origins only, and the process refuses to start with `NODE_ENV=production`.
Status PROPOSED.

## Implementation ADRs (added during M5)

**ADR-020:** M5.1 adds the three domains the storyboard still lacked, inside the same engine (so in-app worlds and `simulator-api` behave identically) and with pure rules in `@bp/domain/m5`. Choices, all reversible:
(1) **Substitution (REQ-SUB-01, E2E-004).** Partner staff report a line they cannot fill (`substitution.propose`, own organization, order still CREATED/ACCEPTED/PREPARING, stocked kinds only). That item's live stock goes to 0. The Panther AI stand-in (`suggestSubstitute`) is deterministic and only offers **curated** similar items (`SIMILAR_ITEMS` seed map) from the same provider and kind with enough stock; ties go to curated order, then closest price. It never offers an unrelated product just because it is in stock, and returns i18n rationale keys either way. Nothing changes until the customer answers: while a proposal waits, `startPreparing`/`markReady` fail with `SUBSTITUTION_APPROVAL_REQUIRED`. Approve revalidates stock and price, swaps the line and recomputes the total; reject or expiry removes the line, records `order.refund_simulated`, and cancels an order left empty. Expiry is 30 minutes of virtual time and is swept only inside mutating commands and `advanceClock`, never in reads, so replay stays exact.
(2) **Event workspace (REQ-EVT-02, E2E-007).** Checking out cart lines that came from an event draft opens an `EventRecord` (CONFIRMED, version 1, four planning tasks). Revisions are proposed against the version the organizer last saw (docs/05 invariant 4) and carry a pure `revisionImpact` (quote before/after, deltas, affected providers). Approval (`event.approve`, Org Admin) applies atomically when the base version is still current; otherwise the revision becomes CONFLICT. `rebaseEventRevision` re-proposes a conflicted revision on the current version with a field-level three-way merge (only the fields that revision changed from its own base). Task ticks never bump the version, so they never conflict. Revisions are accepted while LIVE; completing or cancelling an event withdraws revisions still in review. Line items in a revision are re-quoted but not yet pushed into partner orders (that wiring is M5.2).
(3) **Support (REQ-COM-01, E2E-009).** A customer request is triaged by deterministic keyword rules (`triageSupportMessage`, EN and ES). The AI may share order status itself; anything else is handed to a person, and it never issues credits or re-deliveries. Only the assigned agent (or an Org Admin) may reply or resolve. CREDIT is simulated, capped at the order total (`FORBIDDEN_SCOPE` above it), recorded as `ticket.credit_simulated` in the journal; there is no wallet ledger yet. Messages written by the AI or system are stored as i18n keys with parameters, so the same ticket reads correctly in either language.
(4) **Roles.** New actions: PARTNER_STAFF `substitution.propose`; SUPPORT_AGENT `event.read`, `ticket.read|work|resolve`; ORG_ADMIN adds `event.approve`, `event.operate`. Views hide controls a role lacks, and the adapter refuses them regardless.
(5) **State.** Engine state is v5; a v4 snapshot migrates by adding empty M5 collections.
Status PROPOSED.

**ADR-021:** M5.2 completes the customer screens on web and mobile and closes the M5.1 gaps that blocked them. Choices, all reversible:
(1) **Wallet ledger (docs/12, simulated).** The engine keeps an append-only list of `WalletEntry` records: `CREDIT` (support credits, and any refund of an order that was paid from the wallet), `REFUND` (money "returned to the test card", shown for history only, no balance change) and `DEBIT` (paying with `SIM_WALLET`). The balance is derived from the entries, never stored. Refunds are written by the same transitions that already ended or shrank an order (store rejection, approved cancellation, removed or substituted-away lines, event changes), each with an i18n reason key. Paying with the wallet fails as a declined payment (`failureCode: WALLET_INSUFFICIENT`, cart unchanged) when the balance does not cover the total; no partial wallet payments. Approving a substitute settles its price difference in the same ledger: a cheaper substitute refunds the difference, and on a wallet-paid order a pricier one is debited from the wallet (refused, with nothing changed, if the credit does not cover it), so a later full refund returns exactly what was paid.
(2) **Notifications from the journal.** The customer's feed is a projection of the audit journal (`NOTIFY` map of event types the customer cares about, own actions excluded, newest 50) plus a per-customer read pointer (`markNotificationsRead(upToSequence)`, forward only). No separate notification store, so replay reproduces it exactly. Push, email and SMS remain out of scope.
(3) **Event changes reach partner orders.** When an approved revision changes item quantities, increases become one new CREATED order per provider (stock reserved, or the approval fails with `AVAILABILITY_CHANGED` and nothing changes); decreases come off that event's CREATED or ACCEPTED orders, newest first, releasing stock and refunding. A decrease that would touch an order already being prepared, or a booked service, fails the approval with `VALIDATION_FAILED` and changes nothing (as does reducing a line that is waiting on the customer's substitution answer); the organizer can then propose a smaller change. A guest-count change alone still does not re-estimate quantities.
(4) **Event timeline and chat.** The timeline is a projection of journal events for the event and its orders, labeled by who acted. Organizer and events team messages are stored on the event (1–1000 characters, closed once the event ends); the journal records only that a message was posted and by which side, never its text (no PII in logs). The team replies from the admin Events view with `event.operate`.
(5) **Tracking without maps.** Order tracking is a schematic progress bar derived from the delivery state, with the driver's demo name. No map tiles, geocoding or live location in the prototype; addresses are typed and marked as test data.
(6) **Out of scope, shown honestly.** Promotions shows an empty state that says pricing and offers are business decisions outside the prototype. The role switcher links to the other local demo apps as their demo actors (web only); it does not switch identity inside the customer app. Sign-in, onboarding, OTP, location permission, voice and image input, and per-order chat are deferred.
(7) **State.** Engine state is v6; v4 and v5 snapshots migrate by adding the empty collections.
Status PROPOSED.
