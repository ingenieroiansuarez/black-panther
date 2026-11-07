# Implementation status

**Milestone:** M5 prototype hardening, slice **M5.4**: hardening and sign-off. This is the last M5 slice.
**Gate G5:** accepted by the product owner on 2026-11-06 (sign-off in `docs/18_DEMO_CHECKLIST.md`; A1 and A2 accepted as pending). M6 (production backend) was authorized on 2026-11-07; its plan is `docs/19_M6_PLAN.md`.
**Date:** 2026-11-05. M0–M4, M5.1, M5.2, M5.3a and M5.3b are merged (PRs #1–#9). Earlier reports are in git history (`docs/IMPLEMENTATION_STATUS.md` at each PR).

## 1. Scope (M5 items from `PROMPTS/02_NEXT_MILESTONES.md` still open after M5.3)

| Item | Status | Evidence |
|---|---|---|
| Accessibility audit | axe on 66 screens across the six apps, customer screens at phone size; keyboard skip-link check on the four web apps. 0 violations at any impact level | `tests/e2e/specs/a11y.spec.ts`; `a11y-summary.json` in CI |
| Observability traces | One span per simulator call with correlation id, flow, role, outcome, duration and journal events; per-flow and per-method metrics; no arguments or personal data | `apps/simulator-api/src/trace.ts`; `server.test.ts` "traces every call…" |
| Security test cases | 16 HTTP tests over the docs/12 threat model, and 1 browser test that customer markup renders as text. They found three input-handling gaps, now fixed (ADR-024 §3) | `apps/simulator-api/src/security.test.ts`; `tests/e2e/specs/security.spec.ts` |
| Contract tests | `pnpm test:contract`: OpenAPI parity and simulator responses parsed with the published schemas | `apps/simulator-api/src/contract.test.ts` |
| CI | Dependency audit, contract and security steps; accessibility and trace evidence uploaded | `.github/workflows/ci.yml` |
| Traceability matrix | Every REQ id mapped to screens, contracts, scenarios and tests, plus threat model coverage | `docs/17_TRACEABILITY_MATRIX.md` |
| Signed-off demo checklist | 20-step walkthrough and 5 manual accessibility checks, with a sign-off column | `docs/18_DEMO_CHECKLIST.md` (waiting for your sign-off) |

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Tracing | `apps/simulator-api/src/{trace,world,server}.ts` | `X-Correlation-Id` on every RPC response; `GET /v1/sim/traces`, `GET /v1/sim/metrics` (`audit.read`); `SIM_TRACE_LOG=1` prints JSON lines |
| Hardening | `apps/simulator-api/src/{server,world,main}.ts` | Prototype-key facets refused; argument depth capped at 12; an oversized body closes its connection; non-domain errors answer generically; `createSimServer` refuses production |
| Tests | `apps/simulator-api/src/{security,contract}.test.ts`, `testing.ts` (shared helper), `tests/e2e/specs/{a11y,security}.spec.ts`, `tests/e2e/teardown.ts` | |
| E2E config | `tests/e2e/playwright.config.ts`, `package.json` | Adds professionals-web and customer-mobile to the cross-app suite; keeps traces after the run |
| Dependencies | `package.json`, `pnpm-lock.yaml`, `tests/e2e/package.json` | `@axe-core/playwright` 4.11.0; PostCSS override to 8.5.32; three documented audit exceptions |
| Scripts | `package.json` | `test:contract`, `test:security`, `audit:deps` |
| Contracts | `contracts/openapi.yaml` | `/sim/traces`, `/sim/metrics`, `TraceSpan` |
| Docs | ADR-024 in `docs/15_ADRS.md`, `docs/17_TRACEABILITY_MATRIX.md`, `docs/18_DEMO_CHECKLIST.md`, this report | |

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm format:check` | pass |
| `pnpm lint` | 17/17 tasks pass |
| `pnpm typecheck` | 17/17 tasks pass |
| `pnpm audit:deps` | pass: 0 unaccepted high or critical advisories. 3 high are accepted with reasons (ADR-024 §5); 3 moderate and 1 low are reported |
| `pnpm test` | 13/13 tasks, 221 tests pass: design-tokens 23, ui-web 16, ui-mobile 8, i18n 11, domain 28, contracts 7, api-client 55, simulator-api **27** (19 new), simulator-sdk 6, ops-web 23, customer-web 2, customer-mobile 11, driver-mobile 4 |
| `pnpm test:contract` | 9 pass (7 parity, 2 simulator) |
| `pnpm test:security` | 16 pass |
| `pnpm build` | 6/6 pass |
| `pnpm test:e2e` | 93 passed: customer-web 38, customer-mobile 2, partners-web 14, professionals-web 8, admin-web 8, driver-mobile 2, **cross-app 21** (9 new: 8 accessibility, 1 injection). The first full run had one retry: the phone-size customer scan of 21 screens hit the 30 s default timeout. Those tests now allow 120 s, and the accessibility spec passed 8/8 on rerun |

## 4. Evidence

- **Accessibility:** CI uploads `a11y-summary.json` in the `m5-evidence` artifact. It lists every screen scanned, the number of rules that passed and any findings. This run had no findings on any screen.
- **Traces:** the same artifact holds `sim-traces.json`, with per-flow metrics and the last 500 spans of the e2e run.
- **Screenshots:** this slice changes no screens. Earlier screenshots are in `docs/screenshots/`.

## 5. Demo

Follow `docs/18_DEMO_CHECKLIST.md`. It starts the simulator and the six apps and walks through 20 steps. Each step names the test that already checks it, and there is a column for your sign-off. To see the traces while you go:

```bash
curl -s -H "x-demo-actor: e0000000-0000-4000-8000-000000000009" "http://localhost:4000/v1/sim/metrics"
```

## 6. Known gaps

- The manual screen-reader pass (A1–A5 in the demo checklist) needs a person with VoiceOver or NVDA.
- Partial requirements, each with its reason in `docs/17`:
  - real sign-in (IAM-01)
  - GPS and maps (LOC-01, DRV-01, ADM-01)
  - Apple Pay, Google Pay and coupons (PAY-01)
  - professional equipment (PRO-01)
  - multimodal AI (AI-01)
- Accepted audit exceptions: Zod 3 (fixed only in Zod 4) and image-size under the Expo bundler. Revisit both before any production work.
- Traces are an in-memory ring served by the simulator, not OpenTelemetry. That choice belongs to the production backend.
- Carried over:
  - mobile is verified through web export and jsdom
  - the RPC bridge stands in for the docs/06 REST matrix
  - the Spanish copy needs a native review

## 6a. Self-review before sign-off (ADR-025)

Results on the review branch, local on Windows with Node 22.18 and pnpm 10.28: lint and typecheck pass, 241 unit tests, 103 e2e tests (with #11 merged, plus the walkthrough fixes in `docs/18_DEMO_CHECKLIST.md`), contract and security suites pass. `pnpm format:check` flags line endings only on a Windows checkout with `core.autocrlf=true`.

Decisions for the product owner, each with its current behavior:

- Should a package be sold with no one to operate it? Event Company 1 and Coastal Sound DJ have no demo actor, so their orders can't be worked from a portal.
- Cancelling an event leaves its orders and bookings running. No document sets the rule.
- Approved reschedules and added service hours don't reach bookings (ADR-021 §3 covers quantities only).
- The customer side of a service booking still reads as a delivery: "Quantity" for hours, "Delivery address", and Preparing, On the way, Delivered as its states.

Found by the review and not built, not yet in `docs/17`: customer-mobile search and filters; address edit and delete, and addresses on mobile; order change and chat; offline states; a conversational Panther AI; personalized Home; several SCR-PA and SCR-PR inventory screens; `not-found` and `error` pages; plural forms; scenario titles and some data-borne text in Spanish.

## 7. QA pass before sign-off (branch `claude/m5-qa-pass`)

A crawler visited every reachable screen of the six apps in English and Spanish (104 web pages in each language, plus the mobile tabs), and a sweep clicked 108 buttons one at a time. Both looked for console and page errors, failed requests, overflow at phone width, untranslated text, raw keys and controls that do nothing. Found and fixed:

| Bug | Fix | Regression test |
|---|---|---|
| React hydration error (#418) on every page of the four web apps: the simulation mode line, and the profile's "not shared" note, depended on the browser URL | Shown after hydration | `x:qa-regressions` "every web app hydrates…" |
| The partner, professional and admin portals went back to English on reload | Language saved like in the customer app | `ops-web.test` "the chosen language survives a reload"; `x:qa-regressions` |
| After a reload, portal pages queried as the first role before the saved one loaded (403s in admin, a flash of another role's view) | Pages wait until the saved role is restored | `ops-web.test` "…no query runs as the default actor…"; `x:qa-regressions` |
| Customer Help page 170 px wider than a phone (long order labels in the select) | Form fields shrink to the screen | `x:qa-regressions` "the help form fits…" |
| Customer bottom tab bar pushed "Help" off screen at 390 px | Six tabs share the width | same test |
| Home greeting always said "Good evening" | Time-neutral greeting | — (copy) |
| Admin journal showed record types in English in Spanish mode | Translated | `i18n.test` key parity |

Not bugs: the two buttons the sweep flagged ("All" when already selected, and Print, which opens the browser's print dialog). Product, provider and scenario names stay in English in Spanish mode because they are seed data, not interface copy.

Results after the fixes: format, lint, typecheck, build pass; `pnpm test` 223 pass (2 new); contract 9, security 16; `pnpm test:e2e` 96 pass (3 new in the cross-app suite), none retried.

## 8. Next gate

1. M5 is accepted (G5, 2026-11-06). The two reversible defaults in ADR-025 (5) and (6) are confirmed.
2. Open: the four product questions in §6a, and the screen reader checks A1 and A2.
3. M6 is authorized (2026-11-07). Review the plan in `docs/19_M6_PLAN.md` and ADR-026; M6.1 starts after that.
