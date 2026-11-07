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
| 1 | Admin, as Org Admin: "Reset demo data" in the simulation controls | Empty queues everywhere; the journal starts again | `x:m53b-flows` | ✅ walkthrough |
| 2 | Customer: browse Delivery, search "rose", open Sparkling Rosé, add 2 | Availability on the item, the cart badge updates | `customer-web/e2e/flows`, `m52` | ✅ walkthrough |
| 3 | Customer: add an item from a second store, then check out only one line | One order is placed; the other line stays in the cart | `customer-web/e2e/flows` FLOW-001 | ✅ walkthrough |
| 4 | Customer: check out with the declining test card | A clear decline, nothing charged, the cart is unchanged; retry with the good card works | `customer-web/e2e/flows` E2E-010 | ✅ walkthrough |
| 5 | Partner (Harbor): accept, prepare and mark ready | The order moves on the customer's tracking page live | `x:shared-world` | ✅ walkthrough |
| 6 | Partner (Gaslamp): look for Harbor's order | It is not listed, and cannot be opened | `partners-web/e2e/smoke`, `sim:security.test` | ✅ walkthrough |
| 7 | Admin, as Dispatcher: offer the delivery to Driver A | The driver app shows the offer | `x:shared-world` | ✅ walkthrough |
| 8 | Driver: accept, pick up, run the recipient check, deliver | The customer sees Delivered; the journal lists each step | `driver-mobile/e2e/smoke`, `admin-web/e2e/smoke` | ✅ walkthrough |
| 9 | Partner: report a short item on a new order | The customer gets a substitute to approve or decline; nothing changes until they choose | `x:m5-flows` E2E-004 | ✅ walkthrough |
| 10 | Professional: confirm a bartender request, then try a second one at the same time | The second is refused as a double booking | `professionals-web/e2e/smoke` | ✅ walkthrough |
| 11 | Customer: Panther AI, "Rooftop birthday for 30 guests on Saturday" | A draft to review; the cart stays empty until you approve it | `customer-web/e2e/smoke`, `flows` FLOW-003 | ✅ walkthrough |
| 12 | Customer: book the event, then propose two changes from two tabs | The second change conflicts and can be re-proposed on the new version | `x:m5-flows` E2E-007 | ✅ walkthrough |
| 13 | Admin, as Org Admin: approve the change | The partner and organizer see the new plan; event chat works both ways | `x:m52-flows` | ✅ walkthrough |
| 14 | Customer: Help on an order, "One bottle is missing" | Panther AI triages it and hands off; support's notifications show it at once | `x:m53b-flows`, `x:m5-flows` E2E-009 | ✅ walkthrough |
| 15 | Admin, as Support Agent: reply and resolve with a simulated credit | The credit lands in the customer's wallet and can pay an order | `x:m52-flows` | ✅ walkthrough |
| 16 | Admin, as Org Admin: Catalog, hide Sparkling Rosé | It leaves the customer catalog; no price field is offered | `x:m53b-flows` | ✅ walkthrough |
| 17 | Admin, as Org Admin: Scenarios, run E2E-001 | Every check passes and replay matches the live world | `x:m53b-flows`, `sim:server.test` | ✅ walkthrough |
| 18 | Admin: "Fail next request" in the simulation controls, then retry the next action in any app | One honest error, nothing changed anywhere, the retry succeeds | `x:shared-world` | ✅ walkthrough |
| 19 | Any app: switch the language to Spanish | Copy changes; nothing stays in English | `customer-web/e2e/smoke`, `i18n.test` | ✅ walkthrough |
| 20 | Any web app: press Tab once on load, then Enter | "Skip to main content" appears first and moves focus to the page | `x:a11y` keyboard | ✅ walkthrough |

### Product rules (M5.5, ADR-027)

Run these after step 13, on the event booked in step 11. They are not part of the M5 sign-off above.

| # | Do this | You should see | Automated | Signed off |
|---|---|---|---|---|
| 21 | Customer: open the event's mixologist and DJ orders | "Your booking" with the event's date and hours, states in booking words (Requested, Confirmed), "Service at" instead of "Deliver to", and no delivery steps | `api-client/m55.test` | |
| 22 | Customer: propose the event a day later; Admin, as Org Admin: approve it | Both bookings move to the new date; a mixologist booking already confirmed goes back to "Awaiting answer" in the professional portal | `api-client/m55.test` rule 2 | |
| 23 | Customer: propose 2 more mixologist hours; approve it | The same booking now lasts 6 hours and its order total grows; no second booking appears | `api-client/m55.test` rule 2 | |
| 24 | Partners portal, as Partner Store 3 · Event Company 1; Professionals portal, as Coastal Sound DJ | Each sees only its own orders or bookings and can work them | `api-client/m55.test` rule 3, `api/security.test` | |
| 25 | Admin, as Org Admin: Events, "Cancel event", give a reason and confirm | The event is Cancelled; every order of it is Cancelled and refunded in the wallet; the bookings are Cancelled. If an order is already on its way, the cancellation is refused and nothing changes | `ops-web.test`, `api-client/m55.test` rule 1 | |

Step 9 leaves Sparkling Rosé at zero, so the event drafted in step 11 proposes a similar drink in stock and says so in its assumptions. If no similar drink has enough stock, or you raise a quantity past it, the planner marks the item "Only N available" and blocks Next until you lower it.

## Accessibility pass (manual)

axe scans every screen in CI (`x:a11y`, 66 screens, WCAG 2.2 A and AA tags). Automated scans cannot judge everything, so these are checked by hand:

| # | Check | How | Signed off |
|---|---|---|---|
| A1 | Screen reader reads the checkout in a sensible order, and announces errors | VoiceOver (macOS or iOS) or NVDA, steps 3 and 4 | Accepted as pending: not run |
| A2 | Live updates are announced without moving focus | Screen reader on the customer's order tracking while step 5 runs | Accepted as pending: not run |
| A3 | Everything works with the keyboard alone, with focus always visible | Steps 2 to 4 and 14 without a mouse | ✅ walkthrough |
| A4 | Reduced motion is respected | Turn on "Reduce motion" in the OS and repeat step 5 | ✅ walkthrough |
| A5 | Text zoom to 200% does not hide content or controls | Browser zoom on the cart and an admin table | ✅ walkthrough |

## Pre-sign-off walkthrough (Claude, 2026-11-06)

Steps 1 to 20 and A3 to A5 were run in order in the built apps, in real browsers, against an isolated simulator: 23 of 23 in two consecutive runs from a clean world, with no page errors. Step 17 ran last because it resets the world. The mobile apps ran as web exports, not on a device. A3 covers customer-web at desktop width, and A5 covers the cart and the admin orders table.

A1 and A2 were not run: they need a person with a screen reader.

The walkthrough found two defects the suites had missed, both fixed: search didn't ignore accents, so "rose" didn't find "Rosé" (step 2), and the event planner let a customer reach the end with an item out of stock, then failed without naming it (step 12).

## Out of scope for this prototype

These are known and recorded in the ADRs, so they are not failures of the demo: real sign-in, payments, age verification, maps, routes and GPS, route optimization, driver pay, and invitations or role changes. Each is listed with its reason in `docs/17_TRACEABILITY_MATRIX.md`.

## Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Product owner | ian | 2026-11-06 | Accept M5 |

The product owner accepted M5 on the evidence of the pre-sign-off walkthrough above (steps 1 to 20 and A3 to A5 marked "✅ walkthrough"). A1 and A2 were not run and are accepted as pending: they need a person with a screen reader, and stay open for a later pass. The same decision confirms the two reversible defaults in ADR-025 (5) and (6).
