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

## Entities and invariants
- `User(id, locale, status)`; `IdentityProvider(userId, provider, externalSubject)`; `Organization(id,type)`; `Membership(userId,organizationId,roleIds)`; `PermissionGrant(scope,action,resource)`; `Address(userId,geo,deliveryNotes)`.
- `CatalogItem(id,kind,ownerOrgId,variants)` with kinds PRODUCT, SERVICE, RENTAL, PACKAGE, CUSTOM; `InventoryPosition(itemId,locationId,onHand,reserved)`; `AvailabilitySlot(resourceId,start,end,capacity)`.
- `Cart(id,ownerId,version)`; `CartLine(id,kind,itemId,providerId,quantity,timeWindow,priceSnapshot)`; `CheckoutSession(id,cartId,selectedLineIds,state,idempotencyKey)`; `FulfillmentGroup(id,providerId,mode)`; `Order(id,checkoutId,providerId,state)`; `OrderLine`.
- `Booking(id,resourceId,customerId,window,state,holdExpiresAt,version)`; `Event(id,ownerId,venueId,state,currentRevision)`; `EventRevision(id,eventId,baseVersion,diff,approvalState)`; `EventTask`, `EventDocument`, `EventParticipant`, `EventResourceAllocation`.
- `Delivery(id,orderId,state)`; `Assignment(id,deliveryId,driverId,revision)`; `Route(id,driverId,version)`; `Stop(id,routeId,sequence,kind,geo)`; `DeliveryEvidence`.
- `PaymentIntent(id,checkoutId,amount,currency,state)`; `LedgerAccount(id,ownerId,currency)`; `LedgerEntry(id,transactionId,accountId,debit,credit)`; `Coupon`, `CreditGrant`.
- `Conversation(id,contextType,contextId)`; `Message`; `SupportTicket`; `AuditEvent`; `OutboxEvent`; `SimulationScenario`.

## Invariants
1. Cart line has exactly one kind and valid provider. No committed checkout silently mutates cart lines.
2. Partial checkout operates on explicit line IDs and retains other lines; successful retries do not duplicate orders.
3. Booking time windows cannot exceed capacity; held inventory is released on expiry/cancel.
4. Event revisions require matching base version; approved revision applies atomically and increments version.
5. Payment ledger balances per currency/transaction; wallet is never modeled as a freely mutable balance field.
6. Delivery assignment changes preserve history; route stop order remains unique per route revision.
7. Every command is scoped to user + organization + resource; tenant boundaries enforced on reads and writes.
8. Event streams carry eventId, aggregateId, version, occurredAt, correlationId; consumers dedupe.

## Relationship sketch
`User 1-* Membership *-1 Organization`; `Cart 1-* CartLine`; `CheckoutSession 1-* FulfillmentGroup 1-* Order/Booking`; `Event 1-* EventRevision/Task/Participant/Booking`; `Order 0-* Delivery 1-* Assignment`; `Conversation -> Order|Booking|Event|Ticket`.
