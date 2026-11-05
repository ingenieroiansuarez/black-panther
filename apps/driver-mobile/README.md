# driver-mobile (M3 prototype)

Expo SDK 54 driver app (Driver A / Driver B, switch in the header): availability toggle, offers with accept/decline, pickup check with a required note, start driving, arrival, **simulated** recipient check (never captures a real ID), exception reports, return to store, and history.

Verified through Vitest (react-native-web) and Playwright on the Metro web export (`pnpm build && pnpm test:e2e`, port 3600). Native device runs are a later gate (ADR-016). All data is simulated and in memory (ADR-017).
