# tests/e2e: cross-app suite

Starts `simulator-api` (port 4100) and the built customer-web (4110), partners-web (4130), admin-web (4150) and
driver-mobile web export (4160), then drives each app as a different actor in its own browser context.

```bash
pnpm --filter @bp/customer-web --filter @bp/partners-web --filter @bp/admin-web --filter @bp/driver-mobile build
pnpm --filter @bp/e2e-cross-app test:e2e
```

Screenshots land in `test-results/screenshots/`. Per-app smoke suites stay in each app's `e2e/` folder.
