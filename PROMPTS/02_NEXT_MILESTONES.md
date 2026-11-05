# Follow-up prompt templates (run only after previous gate is accepted)

## M2 customer vertical slice
Implement customer-web and customer-mobile high-fidelity flows from `docs/07_SCREEN_INVENTORY.md`, using shared contracts and seeded simulator adapter. Cover browse, mixed cart, partial checkout, AI event draft, event wizard, order tracking. Provide screenshot matrix and Playwright/mobile smoke evidence. Do not integrate live payment.

## M3 operations surfaces
Implement Driver, Partners, Professionals and Control Center key views with permission-aware demo actors and event-driven state. Every view must handle loading/error/empty and concurrency. Show cross-app storyboard.

## M4 synchronized simulator
Implement persistent multiuser simulator-api with virtual clock, deterministic seed, event log/replay and scenarios E2E-001..010. Run two browser contexts with different actors and demonstrate synchronization. Fault injection and dedupe tests required.

## M5 prototype acceptance
Complete screen coverage, contract tests, E2E suite, accessibility audit, CI, observability traces, security test cases. Produce traceability matrix and signed-off demo checklist. No production backend without explicit approval.
