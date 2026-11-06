# Prototype demo checklist (M5 sign-off)

This is the walkthrough for accepting M5 (gate G5 in `docs/00_MASTER_INDEX.md`). Each row is one thing to do in the running prototype and what you should see. The "Automated" column names the test that already checks it in CI. The last column is for the reviewer: mark it ✅ when you see it work, or write what went wrong.

## Setup

```bash
pnpm install
pnpm build
pnpm dev:sim                                     # simulator-api on http://localhost:4000
pnpm --filter @bp/customer-web start             # then open each app with ?sim=http://localhost:4000
pnpm --filter @bp/partners-web start
pnpm --filter @bp/professionals-web start
pnpm --filter @bp/admin-web start
pnpm --filter @bp/driver-mobile web              # Expo web
```

Open the customer app at phone width (390 px), and the portals at desktop width. In admin-web, choose who you act as with the "Acting as" switcher.

## Walkthrough

| # | Do this | You should see | Automated | Signed off |
|---|---|---|---|---|
| 1 | Admin, as Org Admin: "Reset demo data" in the simulation controls | Empty queues everywhere; the journal starts again | `x:m53b-flows` | |
| 2 | Customer: browse Delivery, search "rose", open Sparkling Rosé, add 2 | Availability on the item, the cart badge updates | `customer-web/e2e/flows`, `m52` | |
| 3 | Customer: add an item from a second store, then check out only one line | One order is placed; the other line stays in the cart | `customer-web/e2e/flows` FLOW-001 | |
| 4 | Customer: check out with the declining test card | A clear decline, nothing charged, the cart is unchanged; retry with the good card works | `customer-web/e2e/flows` E2E-010 | |
| 5 | Partner (Harbor): accept, prepare and mark ready | The order moves on the customer's tracking page live | `x:shared-world` | |
| 6 | Partner (Gaslamp): look for Harbor's order | It is not listed, and cannot be opened | `partners-web/e2e/smoke`, `sim:security.test` | |
| 7 | Admin, as Dispatcher: offer the delivery to Driver A | The driver app shows the offer | `x:shared-world` | |
| 8 | Driver: accept, pick up, run the recipient check, deliver | The customer sees Delivered; the journal lists each step | `driver-mobile/e2e/smoke`, `admin-web/e2e/smoke` | |
| 9 | Partner: report a short item on a new order | The customer gets a substitute to approve or decline; nothing changes until they choose | `x:m5-flows` E2E-004 | |
| 10 | Professional: confirm a bartender request, then try a second one at the same time | The second is refused as a double booking | `professionals-web/e2e/smoke` | |
| 11 | Customer: Panther AI, "Rooftop birthday for 30 guests on Saturday" | A draft to review; the cart stays empty until you approve it | `customer-web/e2e/smoke`, `flows` FLOW-003 | |
| 12 | Customer: book the event, then propose two changes from two tabs | The second change conflicts and can be re-proposed on the new version | `x:m5-flows` E2E-007 | |
| 13 | Admin, as Org Admin: approve the change | The partner and organizer see the new plan; event chat works both ways | `x:m52-flows` | |
| 14 | Customer: Help on an order, "One bottle is missing" | Panther AI triages it and hands off; support's notifications show it at once | `x:m53b-flows`, `x:m5-flows` E2E-009 | |
| 15 | Admin, as Support Agent: reply and resolve with a simulated credit | The credit lands in the customer's wallet and can pay an order | `x:m52-flows` | |
| 16 | Admin, as Org Admin: Catalog, hide Sparkling Rosé | It leaves the customer catalog; no price field is offered | `x:m53b-flows` | |
| 17 | Admin, as Org Admin: Scenarios, run E2E-001 | Every check passes and replay matches the live world | `x:m53b-flows`, `sim:server.test` | |
| 18 | Admin: "Fail next request" in the simulation controls, then retry the next action in any app | One honest error, nothing changed anywhere, the retry succeeds | `x:shared-world` | |
| 19 | Any app: switch the language to Spanish | Copy changes; nothing stays in English | `customer-web/e2e/smoke`, `i18n.test` | |
| 20 | Any web app: press Tab once on load, then Enter | "Skip to main content" appears first and moves focus to the page | `x:a11y` keyboard | |

The shared world is remembered per tab. A new tab needs `?sim=http://localhost:4000` on its URL, or it opens a private world of its own, as in step 12's second tab.

Step 9 leaves Sparkling Rosé at zero. If you continue to step 12 in the same world, the planner marks it "Only 0 available": lower it to zero to remove it, or add stock in the Partner Portal first.

## Accessibility pass (manual)

axe scans every screen in CI (`x:a11y`, 66 screens, WCAG 2.2 A and AA tags). Automated scans cannot judge everything, so these are checked by hand:

| # | Check | How | Signed off |
|---|---|---|---|
| A1 | Screen reader reads the checkout in a sensible order, and announces errors | VoiceOver (macOS or iOS) or NVDA, steps 3 and 4 | |
| A2 | Live updates are announced without moving focus | Screen reader on the customer's order tracking while step 5 runs | |
| A3 | Everything works with the keyboard alone, with focus always visible | Steps 2 to 4 and 14 without a mouse | |
| A4 | Reduced motion is respected | Turn on "Reduce motion" in the OS and repeat step 5 | |
| A5 | Text zoom to 200% does not hide content or controls | Browser zoom on the cart and an admin table | |

## Pre-sign-off walkthrough (Claude, 2026-11-06)

Steps 1 to 20 and A3 to A5 were run in order in the built apps, in real browsers, against an isolated simulator: 23 of 23 in two consecutive runs from a clean world, with no page errors. Step 17 ran last because it resets the world. The mobile apps ran as web exports, not on a device. A3 covers customer-web at desktop width, and A5 covers the cart and the admin orders table.

A1 and A2 were not run: they need a person with a screen reader. The sign-off columns stay empty for the product owner.

The walkthrough found two defects the suites had missed, both fixed: search didn't ignore accents, so "rose" didn't find "Rosé" (step 2), and the event planner let a customer reach the end with an item out of stock, then failed without naming it (step 12).

## Out of scope for this prototype

These are known and recorded in the ADRs, so they are not failures of the demo: real sign-in, payments, age verification, maps, routes and GPS, route optimization, driver pay, and invitations or role changes. Each is listed with its reason in `docs/17_TRACEABILITY_MATRIX.md`.

## Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Product owner | | | Accept M5 / Changes needed |
