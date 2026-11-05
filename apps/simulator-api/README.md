# simulator-api

Shared, persistent, deterministic simulated world for every prototype app (docs/10, ADR-003, ADR-019).
**Dev/test only:** `src/main.ts` refuses to start when `NODE_ENV=production`.

```bash
pnpm dev:sim                                   # http://localhost:4000, db at apps/simulator-api/.data/simulator.sqlite
PORT=4100 SIM_DB=:memory: pnpm --filter @bp/simulator-api start
```

Point an app at it with `?sim=http://localhost:4000` on the first page load (local origins only; remembered for the
tab) or with `NEXT_PUBLIC_SIM_API_URL` / `EXPO_PUBLIC_SIM_API_URL` at build time. `?sim=off` returns that tab to its
in-app world.

## Identity

Send a demo actor id in `X-Demo-Actor` (or `?actor=` for SSE). Every command is authorized on the server by the same
engine rules as the in-app mock: role actions, organization scope, state-machine guards and versions.
`X-Simulation-Id` (or `?sim=`) picks the world; default `default`.

## Endpoints

| Method | Path                                            | Who          | Notes                                                                                                                                                           |
| ------ | ----------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v1/health`                                    | anyone       |                                                                                                                                                                 |
| POST   | `/v1/rpc` `{facet, method, args}`               | any actor    | the `MockApi` surface over HTTP; `facet` ∈ `customer`, `customer.sim`, `ops`, `ops.sim`; allowlisted methods only. Non-read calls should send `Idempotency-Key` |
| GET    | `/v1/events/stream`                             | any actor    | SSE: `hello`, `change` (everyone), `domain` (only roles with `audit.read`). Resume with `Last-Event-ID` or `?cursor=`                                           |
| GET    | `/v1/sim/state`                                 | any actor    | seed, generation, clock, `commandSeq`, counts, `stateHash`                                                                                                      |
| GET    | `/v1/sim/events?cursor&limit`                   | `audit.read` | journal, cursor-paged                                                                                                                                           |
| POST   | `/v1/sim/reset {seed, scenarioId?, clockMode?}` | Org Admin    | new generation; clears command log and idempotency keys                                                                                                         |
| POST   | `/v1/sim/clock/advance {minutes}`               | Org Admin    |                                                                                                                                                                 |
| POST   | `/v1/sim/faults {kind}`                         | Org Admin    | `NEXT_REQUEST_TIMEOUT`, `STOCK_DROP`                                                                                                                            |
| POST   | `/v1/sim/replay {untilCommand?}`                | Org Admin    | rebuilds from the seed and the command log; reports `matchesLive`                                                                                               |
| POST   | `/v1/sim/scenarios/{id}/run {seed?}`            | Org Admin    | runs a docs/10 scenario on a reset world with a frozen clock                                                                                                    |
| GET    | `/v1/sim/scenarios`                             | anyone       | list with `AVAILABLE` / `PENDING`                                                                                                                               |
| GET    | `/v1/sim/commands`                              | Org Admin    | the command log                                                                                                                                                 |

Errors use the docs/06 envelope `{ error: { code, message, correlationId } }` with matching HTTP status.

## Idempotency

A repeated `Idempotency-Key` with the same request returns the stored response with `Idempotent-Replayed: true`.
The same key with a different request returns `409 IDEMPOTENCY_CONFLICT`. Transient failures
(`DEPENDENCY_UNAVAILABLE`, `RATE_LIMITED`) are not stored, so a retry with the same key can succeed.

## Tests

`pnpm --filter @bp/simulator-api test` covers identity and tenant checks, dedupe and key conflicts (including two
concurrent confirms), injected timeouts, restart persistence with replay parity, journal paging, SSE filtering and every
scenario. The cross-app browser suite is in `tests/e2e`.
