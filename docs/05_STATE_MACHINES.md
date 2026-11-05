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

# State machines and guards
All transitions are commands validated server-side, emit audit events, and return conflict on stale versions. Terminal states do not transition unless explicit reversal workflow exists.

## Checkout
`DRAFT -> VALIDATING -> AWAITING_PAYMENT -> PROCESSING -> COMPLETED|PARTIALLY_COMPLETED|FAILED`; `VALIDATING -> REQUIRES_ACTION` (availability/substitution); `REQUIRES_ACTION -> VALIDATING|CANCELLED`; `AWAITING_PAYMENT -> CANCELLED|FAILED`. `COMPLETED` means commitments were created, not delivered. Compensation on partial downstream failure; idempotency required.

## Order
`CREATED -> ACCEPTED -> PREPARING -> READY -> FULFILLING -> FULFILLED`; alternative `REJECTED`, `CANCEL_REQUESTED -> CANCELLED|CANCEL_DENIED`, `FULFILLMENT_FAILED`, `REFUND_PENDING -> REFUNDED` where policy permits. Never set delivered merely because payment succeeded.

## Booking
`REQUESTED -> CONFIRMED` for auto; `REQUESTED -> PENDING_ACCEPTANCE -> CONFIRMED|DECLINED|EXPIRED`; `CONFIRMED -> CHECKED_IN -> IN_PROGRESS -> COMPLETED`; `CONFIRMED -> CANCELLED`; `IN_PROGRESS -> DISPUTED`. Guards: capacity, overlap, required confirmations, time windows.

## Delivery
`CREATED -> UNASSIGNED -> ASSIGNED -> AT_PICKUP -> PICKED_UP -> IN_TRANSIT -> AT_DROPOFF -> DELIVERED`; failure branches `DELIVERY_FAILED -> RETURNING -> RETURNED`; assignment may change with audit event, not a destructive state overwrite. Proof/age policy adapter required for final delivery in production.

## Event
`DRAFT -> QUOTED -> CONFIRMED -> PREPARING -> LIVE -> COMPLETED`; alternatives `CANCELLED`, `ON_HOLD`. Revisions are separate: `PROPOSED -> REVIEWING -> APPROVED|REJECTED|WITHDRAWN -> APPLIED`; stale base version => `CONFLICT` with rebase required. Event can remain LIVE during revision.

## Support
`OPEN -> TRIAGED -> ASSIGNED -> WAITING_CUSTOMER|WAITING_PROVIDER|RESOLVED -> CLOSED`; `RESOLVED -> REOPENED` allowed. AI-to-human handoff retains conversation context but filters PII by role.

## Payment simulation
`CREATED -> REQUIRES_METHOD -> AUTHORIZED -> CAPTURED`; failures `DECLINED`, `CANCELLED`, `REFUND_PENDING -> REFUNDED`. No actual charges in prototype.

## Substitution
`DETECTED -> PROPOSED -> AWAITING_APPROVAL -> APPROVED|REJECTED|EXPIRED`; approval triggers revalidation of price/availability, then applies only if still valid.

## Transition event shape
`{eventId,aggregateType,aggregateId,aggregateVersion,eventType,actorId,organizationId,occurredAt,correlationId,payload}`. Illegal transition => HTTP 409 with stable error code and allowedActions.
