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

## API conventions
Base `/v1`; JSON; UUID identifiers; RFC3339 timestamps UTC; IANA timezone for event/booking display; ISO 4217 currency; integer minor units for monetary values. Responses `{data,meta?}`; errors `{error:{code,message,details?,correlationId}}`. Cursor pagination; explicit `Idempotency-Key` on commits; `If-Match`/version for concurrent writes; `X-Correlation-ID` propagated. Authentication bearer token or session; organization scope explicit and server-validated.

## Domain endpoint matrix (planned; seed OpenAPI is intentionally partial)
| Domain | Commands/queries |
|---|---|
| Identity | POST /auth/session, GET /me, GET /me/memberships, POST /session/switch-context |
| Catalog | GET /catalog/items, GET /catalog/items/{id}, GET /catalog/search, GET /availability |
| Cart | GET /cart, POST /cart/lines, PATCH /cart/lines/{id}, DELETE /cart/lines/{id} |
| Checkout | POST /checkout/sessions, POST /checkout/sessions/{id}/validate, POST /checkout/sessions/{id}/confirm, POST /checkout/sessions/{id}/cancel |
| Orders | GET /orders, GET /orders/{id}, POST /orders/{id}/change-requests, POST /orders/{id}/cancel-requests |
| Booking | POST /bookings, GET /bookings/{id}, POST /bookings/{id}/accept, POST /bookings/{id}/check-in |
| Events | POST /events, GET /events/{id}, POST /events/{id}/revisions, POST /events/{id}/revisions/{revisionId}/approve, GET /events/{id}/tasks |
| Dispatch | GET /dispatch/queue, POST /deliveries/{id}/assign, POST /deliveries/{id}/reassign, POST /routes/{id}/optimize |
| Messaging | GET /conversations/{id}/messages, POST /conversations/{id}/messages, POST /tickets |
| AI | POST /ai/sessions, POST /ai/sessions/{id}/messages, POST /ai/proposals/{id}/approve |
| Simulation | POST /sim/reset, POST /sim/clock/advance, POST /sim/scenarios/{id}/run, GET /sim/events, GET /sim/state |

## Example: partial checkout
Request `POST /v1/checkout/sessions` with `{cartId,selectedLineIds:[...],mode:'PARTIAL'}`. Validate all selected lines; produce groups and pending approvals; confirm with idempotency key. Response contains checkoutSessionId, committedLineIds, retainedLineIds, group statuses and next actions. No silent replacement.

## Events and subscriptions
`GET /v1/events/stream?cursor=...` SSE or authenticated WebSocket; client resync after reconnect via cursor, no reliance on live stream as authoritative history. Topics: `cart.updated`, `checkout.updated`, `order.updated`, `booking.updated`, `delivery.updated`, `route.updated`, `event.revision.updated`, `ticket.updated`, `notification.created`.

## Error codes
`AUTH_REQUIRED`, `FORBIDDEN_SCOPE`, `RESOURCE_NOT_FOUND`, `VERSION_CONFLICT`, `INVALID_TRANSITION`, `AVAILABILITY_CHANGED`, `BOOKING_CONFLICT`, `SUBSTITUTION_APPROVAL_REQUIRED`, `PAYMENT_SIMULATED_DECLINE`, `IDEMPOTENCY_CONFLICT`, `RATE_LIMITED`, `DEPENDENCY_UNAVAILABLE`, `VALIDATION_FAILED`, `INTERNAL_ERROR` (an unexpected server failure; the message never carries internals).
