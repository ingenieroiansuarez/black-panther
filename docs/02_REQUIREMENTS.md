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

## Functional requirements (approved)
| ID | Requirement | Acceptance summary |
|---|---|---|
| REQ-IAM-01 | Email, phone, Google, Apple and guest browse | All entry points render; auth flows mockable; guest gated at checkout |
| REQ-IAM-02 | Global identity, org memberships and multi-role RBAC | Scoped access; role switch; denied operations tested |
| REQ-LOC-01 | Multiple addresses, GPS and map picker | Saved address CRUD and permission-denied fallback |
| REQ-CAT-01 | Products, services, rentals, packages and custom items | Browse/search/filter/detail with variant availability |
| REQ-CART-01 | Unified multi-provider cart | Mixed line types and provider grouping |
| REQ-CHK-01 | Combined or partial checkout | Selected lines committed, unselected lines retained; idempotent retry |
| REQ-SUB-01 | AI alternatives require explicit approval | No silent substitution; quote recalculated |
| REQ-PAY-01 | Cards, Apple Pay, Google Pay, wallet, credits and coupons | Simulated adapters; no real charges in prototype |
| REQ-ORD-01 | Track, change, cancel, chat, support | State-gated actions and audit trail |
| REQ-DRV-01 | Optimized multipoint dispatch with manual override | Reassign, route updates, evidence and failures |
| REQ-PRO-01 | Professional profile, calendar, team, equipment and check-in | Hybrid auto/manual confirmation; conflict detection |
| REQ-EVT-01 | Event packages, wizard, conversational planner | Shared EventDraft canonical representation |
| REQ-EVT-02 | Event workspace, tasks, docs, timeline, revisions | Versioned proposals, approvals, concurrency checks |
| REQ-COM-01 | Chat, tickets, human escalation, notifications | Context-linked threads and permission boundaries |
| REQ-AI-01 | Multimodal, context-aware panther AI | Typed tool calls, confirm gates, fallback, traceability |
| REQ-ADM-01 | Advanced operations center | Map, alerts, queue, metrics, manual intervention |
| REQ-SIM-01 | Multiuser synchronized simulator | Seed, virtual time, replay, cross-app events |
| REQ-NFR-01 | Security, accessibility, observability and CI | Quality gates automated and evidenced |
| REQ-I18N-01 | Extensible locale framework | English seed + sample Spanish locale; no hardcoded copy |

## Edge cases to prototype
Guest attempts checkout; location denied; item out of stock mid-checkout; simultaneous booking conflict; partial checkout success; payment authorization fails; driver cancels after pickup; GPS stale; professional declines; event revision conflicts; refund simulation; AI tool timeout; duplicate webhook/event; offline client resync; chat escalation; restricted action by wrong org.

## Nonfunctional targets (proposed, not user-approved SLAs)
UI responsiveness on representative mid-range mobile; accessible keyboard navigation and contrast; deterministic E2E; audit of privileged actions; trace IDs across UI, simulator and services; no secrets or payment details in logs. Define numeric latency/availability targets during production planning rather than fabricate SLAs.
