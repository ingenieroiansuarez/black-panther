# Black Panther

Prototype monorepo for Black Panther: premium beverage delivery, professional services and private events in San Diego.

> **Prototype only.** All data, payments, deliveries, AI suggestions and age checks are simulated. See `CLAUDE.md` for the engineering contract and `docs/00_MASTER_INDEX.md` for the full specification.

## Quick start

```bash
corepack enable          # uses pnpm 10 from package.json
pnpm install
pnpm --filter @bp/customer-web dev   # http://localhost:3000
```

## Commands

| Command                             | What it does                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm lint`                         | ESLint across all workspaces                                                 |
| `pnpm typecheck`                    | TypeScript `--noEmit` across all workspaces                                  |
| `pnpm test`                         | Vitest unit/component tests                                                  |
| `pnpm build`                        | Production build of the four web apps and two Expo web exports               |
| `pnpm test:e2e`                     | Playwright smoke tests (run `pnpm build` first; installs no browsers itself) |
| `pnpm format` / `pnpm format:check` | Prettier                                                                     |

## Layout

```
apps/customer-web        Next.js customer web
apps/customer-mobile     Expo customer app (verified through its web export)
apps/partners-web        Partner Portal for stores
apps/professionals-web   Professional Portal
apps/admin-web           Control Center: dispatch, support, catalog, scenarios
apps/driver-mobile       Expo driver app (verified through its web export)
apps/simulator-api       Shared simulated world behind all six apps
apps/api                 Production backend: not started, needs M6 authorization
packages/ops-web         Shared portal views and shell
packages/domain          Deterministic business rules
packages/api-client      Contracts' client, in-app mock and seed data
packages/design-tokens   Semantic tokens, CSS variables, WCAG contrast checks
packages/i18n            Message catalogs (English seed, Spanish sample) and translator
packages/ui-web          Accessible React components + styles
packages/ui-mobile       React Native components (tested via react-native-web)
docs/ contracts/ PROMPTS/  Engineering handoff V1 (source of truth)
```

Current milestone status: [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md).

## License

Copyright (c) 2026 Ian Suarez. All rights reserved.

This is proprietary software, **not open source**. The repository being publicly visible does not grant any right to copy, modify, distribute or use the code, designs, brand or mascot. See [`LICENSE`](LICENSE) for the full terms.
