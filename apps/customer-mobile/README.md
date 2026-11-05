# customer-mobile

Expo SDK 54 customer app (M2 slice). Same contracts, domain rules and mock API as `customer-web` (ADR-015, ADR-016).

Screens: home, delivery/services browse, item detail, unified cart with provider groups and partial selection, checkout (stock-change issues, address, ASAP/scheduled, simulated payment, decline + retry), confirmation, orders and tracking timeline with simulated provider steps, event packages, 3-step event planner with quote, Panther AI draft with explicit approval. EN/ES switch in the header.

```bash
pnpm --filter @bp/customer-mobile start      # Expo dev server (scan with Expo Go / open web)
pnpm --filter @bp/customer-mobile test       # full-app smoke via react-native-web (Vitest)
pnpm --filter @bp/customer-mobile build      # Metro web export to dist/
pnpm --filter @bp/customer-mobile test:e2e   # Playwright against dist/ at phone size
```

The mock keeps state in memory on mobile (no persistence). No real payments, deliveries or identity checks.
