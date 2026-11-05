# admin-web · Control Center (M3 prototype)

Operations console for **Dispatcher**, **Support Agent** (read-only dispatch) and **Org Admin**.

- `/` overview: open orders, deliveries waiting or on the road, pending bookings, exceptions.
- `/dispatch` offer and reassign deliveries with full assignment history; driver availability.
- `/orders` every order across organizations.
- `/journal` the append-only event journal, newest first.

The simulation console plays partners, professionals and drivers so the whole storyboard can be run here (ADR-017). `pnpm dev` (port 3003), `pnpm build && pnpm test:e2e` (port 3500).
