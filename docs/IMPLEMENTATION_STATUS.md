# Implementation status

**Milestone:** M0 (repository baseline) + M1 first slice (Panther UI foundation and customer-web home).
**Gate requested:** G0 (docs/ADRs reviewed) and G1 (design tokens + components), pending visual approval of palette and mascot.
**Date:** 2026-11-05. Nothing from M2–M6 was implemented.

## 1. Spec review summary (from `PROMPTS/01_CLAUDE_START.md` step 1)

- **Approved requirements:** REQ-IAM-01 … REQ-I18N-01 in `docs/02_REQUIREMENTS.md`. This run touches REQ-CAT-01 (browse cards), REQ-CART-01 (mixed cart, provider grouping, client-side only), REQ-SUB-01/REQ-AI-01 (explicit approval UI only), REQ-NFR-01 (CI, a11y checks) and REQ-I18N-01 (EN seed + ES sample).
- **Proposed ADRs:** ADR-001…008 unchanged; ADR-009…013 added for implementation choices (see `docs/15_ADRS.md`).
- **Contradictions / ambiguities logged:**
  1. The same branding/principles header is repeated at the top of every doc; treated as one statement, not separate requirements.
  2. `docs/10_SIMULATOR.md` forbids localStorage as system of record, while M1 has no simulator yet. Resolved via ADR-012: demo cart mirrored to `sessionStorage` only, clearly temporary.
  3. Token seed text colors were not specified for text on pink/gold. Resolved via ADR-013 (`text.onBrand` = canvas color), verified ≥ 4.5:1.
  4. The seed OpenAPI uses UUIDs for items; fixtures use valid-format fictional UUIDs to stay contract-compatible.
- **Blockers:** none for M1. Open product items: final mascot art, palette approval, brand/trademark clearance of the name and character (not a legal conclusion, just flagged).

## 2. What was built

| Area | Files | Notes |
|---|---|---|
| Workspace | `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.nvmrc` | pnpm 10 + Turborepo, layout from `CLAUDE.md` |
| CI | `.github/workflows/ci.yml` | format, lint, typecheck, unit tests, build; separate Playwright job with report artifacts |
| Design tokens | `packages/design-tokens/src/*` | semantic colors, radius, spacing, type, motion, 44px tap target, CSS variable generator with reduced-motion override, WCAG contrast utility |
| i18n | `packages/i18n/src/*` | typed message keys, EN seed, ES sample, `{param}` formatting, integer-minor-unit money formatting |
| Web UI | `packages/ui-web/src/components/*`, `styles.css` | Button, TextField, ProductCard, CartLine, StatusBadge, AIProposalCard, Modal, LoadingSkeleton, EmptyState, PantherMark (placeholder) |
| Mobile UI | `packages/ui-mobile/src/*` | React Native versions of the same set (except PantherMark), `useReducedMotion` |
| Customer web | `apps/customer-web/src/**` | Home with Delivery / Services / Events / Panther AI entries, catalog pages, unified cart with provider groups, AI demo with explicit approval, EN/ES switch |
| Placeholders | `apps/*/README.md`, `packages/{contracts,api-client,domain,simulator-sdk,config}/README.md` | specified for later milestones, no code |

No dead controls: every button either navigates, mutates visible state (cart count, toast, quantity, selection), validates, or opens a dialog that explains what is coming in M2.

## 3. Commands executed and results (local, Node 22.23, pnpm 10.28)

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | pass |
| `pnpm format:check` | pass |
| `pnpm turbo run lint typecheck test build --force` | 16/16 tasks pass |
| ↳ `@bp/design-tokens` tests | 23 passed (includes 18 WCAG contrast pair checks) |
| ↳ `@bp/i18n` tests | 11 passed (key parity, placeholder parity, money) |
| ↳ `@bp/ui-web` tests | 16 passed (behaviour + axe-core checks, focus trap) |
| ↳ `@bp/ui-mobile` tests | 8 passed (via react-native-web) |
| ↳ `@bp/customer-web` unit tests | 6 passed (cart reducer invariants) |
| `pnpm test:e2e` (Playwright, Pixel 7 + Desktop Chrome) | 16 passed (8 scenarios × 2 viewports) |

CI has not run yet on GitHub at the time of writing; see the pull request checks.

## 4. Demo

```bash
pnpm install && pnpm --filter @bp/customer-web dev
# open http://localhost:3000
```

Try: add a product from the home page (cart badge + toast), open the cart and change quantities or untick lines (subtotal updates), press "Continue to checkout" (M2 notice dialog), open Panther AI and submit empty then a description, approve the proposal (17 items land in the cart), switch EN → ES.

Screenshots: `docs/screenshots/` (`home-*`, `ai-approved-*`, `cart-*`, desktop and mobile).

## 5. Accessibility notes

- All text/background token pairs asserted ≥ 4.5:1 (focus ring ≥ 3:1).
- axe-core runs in component tests (color-contrast excluded in jsdom; covered by token tests).
- Skip link, labelled nav, `aria-current`, live regions for toasts and AI decisions, focus-trapped modal that restores focus, 44px minimum targets, status never color-only.
- `prefers-reduced-motion` zeroes motion tokens and disables animations; RN components read the OS setting.
- Not yet done: manual screen reader pass (VoiceOver/TalkBack/NVDA), automated axe on full pages in Playwright.

## 6. Known gaps

- Palette, typography and the PantherMark are **placeholders pending approval** (ADR-007/013). Fonts fall back to system serif/sans; no web fonts are loaded.
- No Storybook yet; component examples live in tests and the customer-web pages. Storybook (or Ladle) is a candidate for the M1 visual review.
- `customer-mobile` (Expo) app not scaffolded; `ui-mobile` is only exercised through react-native-web.
- Cart and AI are client-side demo state; no simulator, contracts package or API client yet.
- No auth, addresses, checkout, payments or order tracking (M2+).
- Spanish catalog is a sample and needs native review.
- `pnpm test:e2e` requires a prior `pnpm build` and installed Playwright browsers.

## 7. Next gate

1. Review and approve (or adjust) tokens, mascot placeholder direction, and ADR-009…013 → closes G0/G1.
2. Then **M2 customer vertical slice** per `PROMPTS/02_NEXT_MILESTONES.md`: Expo customer-mobile, `packages/contracts` (OpenAPI → Zod), browse/detail, mixed cart, partial checkout with idempotency, event wizard, AI event draft, order tracking, screenshot matrix.
