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

## Panther AI capabilities
Text, voice and image input where available; intent routing; product discovery, personalized recommendations, event planning, quantity estimates, draft cart edits, draft quote, order tracking and support triage. Voice transcription and image understanding through interchangeable adapters; do not claim multimodality is implemented if only text works.

## Trust boundaries
LLM produces typed proposals, never direct database writes. Tools run as current user and organization with least privilege. Tool allowlist; JSON Schema/Zod validation; deterministic business rule checks; confirmation token for commit, substitutions, payments, booking changes and refunds. Never treat model-generated price, inventory or delivery time as authoritative.

## Proposed tool contracts
`searchCatalog(query,filters)`, `checkAvailability(itemIds,timeWindow)`, `draftCartMutation(lines)`, `draftEvent(planInput)`, `estimateEventNeeds(guestCount,preferences)`, `draftQuote(eventDraftId)`, `getOrderStatus(orderId)`, `createSupportTicket(context)`. Commit endpoints are separate, gated and idempotent.

## EventDraft schema outline
`{title,locale,venue,addressId,dateTime,timeZone,guestCount,theme,preferences,dietaryNotes,items:[{kind,referenceId,quantity,duration}],assumptions,missingFields}`. Schema versioned and validated; partial drafts permitted, cannot confirm until mandatory fields complete.

## Safety and evaluation
No autonomous purchases, no unapproved substitutions, no invented confirmations, no fabricated availability. Prompt injection defenses for catalog descriptions and uploaded docs. Redact sensitive fields from model context. Tool audit with model/version/prompt template ID/latency/outcome. Test adversarial prompts, missing info, multilingual queries, tool errors, out-of-scope actions, hallucinated SKUs, inconsistent prices and escalation. Support human fallback.

## Panther personality
Sophisticated, warm, witty, adaptable; brief in transactional flows, creative in event ideation. Character is original, not an existing copyrighted cartoon. Brand voice must not compromise clarity or consent.
