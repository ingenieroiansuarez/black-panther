# Claude Code — first execution prompt

You are the lead engineer for **Black Panther**, a premium delivery, professional services and private event orchestration ecosystem. Your authoritative specifications are the files in this repository, starting with `CLAUDE.md` and `docs/00_MASTER_INDEX.md`.

## Mission for THIS run: M0 and first slice of M1 ONLY
1. Inspect repository and read all docs. Summarize approved requirements, proposed ADRs, contradictions and any blockers. Do not ask broad discovery questions.
2. Create or refine the pnpm/Turborepo workspace structure from `CLAUDE.md`, keeping apps and packages separated. If dependencies cannot be installed, report exact blockers and leave coherent source scaffolding.
3. Implement `packages/design-tokens`, `packages/ui-web`, `packages/ui-mobile`, `packages/i18n`, and shared tooling configuration. Use proposed dark luxury tokens with pink/gold, but mark palette and mascot artwork as pending approval. Provide a replaceable original panther mascot placeholder, not an imitation of existing cartoon IP.
4. Implement accessible component examples for Button, TextField, ProductCard, CartLine, StatusBadge, AIProposalCard, Modal, LoadingSkeleton and EmptyState. Include reduced-motion behavior and English translation keys with Spanish sample translations.
5. Create a high-fidelity customer-web landing/home route that exposes Delivery, Services, Events and Panther AI entry points, using deterministic fictional data. Buttons must navigate or perform an observable mock action; no dead controls.
6. Establish CI workflows for lint, typecheck, unit tests and build; create first Playwright smoke test and component tests. Execute available commands and report actual results.
7. Write `docs/IMPLEMENTATION_STATUS.md` with changed files, screenshots/demo instructions, tests executed, pass/fail, known gaps and next gate. Do NOT proceed to M2–M6 in this run.

## Non-negotiables
No live payments, real alcohol ordering, real identity verification or unapproved provider integrations. No invented success claims. No unauthorized changes to business requirements. Reuse contract seed and expand through ADRs rather than silently redefining it. Never hardcode visible strings or production credentials.

## Final response format
- Completed scope and files
- Commands actually executed and their outputs
- Test evidence and screenshot paths (if produced)
- ADRs/assumptions made
- Known gaps and exact next milestone
