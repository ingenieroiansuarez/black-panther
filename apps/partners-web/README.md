# partners-web (M3 prototype)

Partner Portal for fictional partner stores. Acts as **Partner Store 1 · Harbor Cellars** or **Partner Store 2 · Gaslamp Mixers** (switcher in the header); each only sees its own organization's orders and stock.

- `/` incoming orders: accept, reject with a reason, start preparing, mark ready (creates the delivery), decide customer cancellation requests.
- `/inventory` stock counts with validation and version-checked saves.

All data is simulated (ADR-017). `pnpm dev` (port 3001), `pnpm build && pnpm test:e2e` (port 3300).
