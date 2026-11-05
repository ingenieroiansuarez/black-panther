# @bp/simulator-sdk

HTTP client for `apps/simulator-api` that implements the same `MockApi` interface as the in-process mock, so screens
do not change between the in-app world and the shared world (ADR-015, ADR-019).

- `createHttpApi({ baseUrl, simulationId?, customerActorId?, timeoutMs?, fetch? })` returns a `SharedApi`.
  State-changing calls carry a fresh `Idempotency-Key`; a call that fails at the network layer is retried once with the
  same key, and the server dedupes it, so a lost response never doubles a commitment.
- `api.subscribe(actorId, onChange)` notifies on every committed change (SSE when `EventSource` exists, otherwise
  polling `/v1/sim/state` every 2 s). Views refetch their projections; the stream is never the record.
- `resolveSimUrl(buildDefault)` decides which world a tab uses: `?sim=<http://localhost:port>` (local origins only),
  `?sim=off`, or the build-time default.
