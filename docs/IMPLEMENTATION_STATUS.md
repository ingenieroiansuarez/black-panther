# Implementation status

**Milestone:** M6 real backend, slice **M6.2**: identity and catalog (`docs/19_M6_PLAN.md`).
**Gates:** G5 accepted on 2026-11-06. M6 authorized on 2026-11-07 (plan PR #15). M6.1 merged (PR #16). The four product rules from the M5 review were accepted as recommended on 2026-11-07 and are built in the prototype as M5.5, next.
**Date:** 2026-11-07. Earlier reports are in git history: M6.1 at PR #16, M5 at PR #14.

## 1. Scope

| Plan item (M6.2) | Status | Evidence |
|---|---|---|
| Parity harness | Built. One script, three backends (in-memory engine, simulator over HTTP, API over HTTP); 20 steps of identity and catalog calls must give identical data or error codes | `apps/api/src/parity/` |
| Users, organizations, memberships, roles | `002_identity_catalog.sql`. A user holds memberships (role plus organization, or platform); partner staff and professionals must have an organization, other roles must not | `identity.test.ts` |
| Sign-in behind `AuthAdapter` | `DevAuthAdapter` (sign in as a seeded user by id) and `NoAuthAdapter` (default). Sessions are 12 h bearer tokens stored only as a SHA-256 hash, revocable | `identity.test.ts`: every demo actor signs in as the simulator's actor; forged, signed-out and expired tokens refused; token never stored |
| Context switch | `POST /session/switch-context` to another of the user's own memberships; the next request acts in it | `identity.test.ts` "a user with two memberships…" |
| Catalog, search, availability | Public `GET /providers`, `/catalog/items`, `/catalog/items/{id}`, `/catalog/search`, `/availability` | `catalog.test.ts` (10 tests) |
| Listing management | `GET /partner/catalog`, `PATCH /partner/catalog/{itemId}` with `If-Match`, `GET /admin/directory` | `catalog.test.ts`: audit row and outbox event per change, stale version refused and audited, hidden listing disappears and counts as sold out, two concurrent editors |
| Tenant isolation and role escalation | Matrix over all nine demo actors and the three guarded operations | `src/security.test.ts` (13 tests), including sign-in switched off |
| Contract | Every route the API serves, with its method, is in `contracts/openapi.yaml`; new schemas `Role`, `Membership`, `Me`, `CreateSession`, `SessionGrant`, `ItemAvailability` with Zod parity | `src/contract.test.ts`; `openapi-parity.test.ts` |

## 2. Decisions

- **Rules written once.** The listing rule (who may change price or visibility, version check, price range, "nothing changed") moved from the mock engine into `@bp/domain` as `planListingUpdate`, and both the engine and the API call it. Search moved to `matchesSearch` in `@bp/domain`, used by customer-web and the API.
- **Actor mapping.** The domain authorizes an `Actor` (id, role, organization). In the API the actor is the signed-in user with their active membership, so `authorize` and `ROLE_ACTIONS` apply unchanged.
- **Development sign-in.** `AUTH_PROVIDER=dev` lets anyone sign in as a seeded user without a secret, like the demo actor switcher. It is off by default, and the API refuses to start with it (or with `SEED_DEMO=1`) when `NODE_ENV=production`. A real provider is the product owner's decision before M6.6.
- **Seeding.** The demo world is loaded from `@bp/api-client`'s fictional seed, so ids match the simulator exactly. It is a start-up option, not a migration, so a production database never contains demo data.
- **Refusals are audited.** A refused listing change writes an audit row with the error code, outside the rolled-back transaction.
- Unknown and malformed sign-ins get the same answer, so sign-in does not reveal which users exist.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28, PostgreSQL 16.15)

| Command | Result |
|---|---|
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck` | Pass |
| `pnpm test` | Pass. `@bp/api` 64 tests in 11 files; `@bp/domain` 34 (6 new); `@bp/contracts` 9 (1 new); `@bp/api-client` 69 unchanged after the rule moved |
| `pnpm test:contract`, `pnpm test:security`, `pnpm audit:deps` | Pass |
| API started with `AUTH_PROVIDER=dev SEED_DEMO=1` | Both migrations applied, demo world seeded; sign-in as Partner Store 1, `GET /me`, search "rose", and a price change all answered as expected |

## 4. Demo

Nothing changes in the apps; they switch to the API in M6.6. To try the API, see `apps/api/README.md`.

## 5. Known gaps

- The API has no cart, checkout or orders yet (M6.3).
- No real sign-in provider: only development sign-in. Invitations and membership management wait for it.
- Search filters in memory over active items; it moves to SQL when the catalog outgrows that.
- The outbox has events but no publisher yet (M6.5).
- Still open from M5: screen reader checks A1 and A2 (accepted as pending).

## 6. Next gate

1. Review and merge this PR (M6.2).
2. Next: M5.5, the four product rules in the prototype (event cancellation, reschedules reaching bookings, portals for Event Company 1 and Coastal Sound DJ, service booking redesign). Then M6.3.
3. Decisions still ahead: sign-in provider (before M6.6) and hosting (before M6.7).
