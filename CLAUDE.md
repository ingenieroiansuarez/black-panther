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

## Claude Code operating contract
1. Inspect repository before writing code. If empty, scaffold monorepo exactly as ADR-001. Do not create a separate project inside the root.
2. Read all documentation in `docs/` and treat it as source of truth. If ambiguous, record an ADR and choose reversible behavior; ask only for blocking decisions.
3. Implement in milestones with passing tests, lint, typecheck and demo evidence before moving on. Never claim a screen, flow or integration works without executing a test or showing reproducible steps.
4. No production money movement, licensed alcohol workflows or real identity verification in prototype. Build adapter contracts and policy flags instead.
5. Every UI must have loading, empty, success, validation error, service error, offline/retry and authorization states as applicable.
6. Use deterministic seed data and stable test IDs; all mock endpoints must satisfy the published schemas.
7. Keep all user-visible text in i18n catalogs. Meet WCAG 2.2 AA goals, support reduced motion and screen readers.
8. Security: no credentials in repo, no authorization solely in frontend, no unbounded LLM tools, no plaintext PII in logs.
9. End every milestone with changed files, commands run, test results, screenshots/demo URLs if available, known gaps, next gate; no unsupported claims.
10. First task is `PROMPTS/01_CLAUDE_START.md`. Do not implement every app in a single pass.

## Proposed repository layout
```
apps/{customer-web,customer-mobile,driver-mobile,partners-web,professionals-web,admin-web,simulator-api,api}/
packages/{design-tokens,ui-web,ui-mobile,contracts,api-client,domain,simulator-sdk,i18n,config}/
docs/ contracts/ tests/{e2e,contract,fixtures}/ infra/ PROMPTS/
```
