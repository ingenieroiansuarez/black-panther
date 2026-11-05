# Screen inventory — baseline v1

Every screen must have navigation target, permissions, data dependencies, loading/empty/error/offline states, accessible labels, responsive behavior, and stable test IDs. Screen names are planning units; routes can share templates.

## Cross-screen UX conventions
- Every action has an enabled/disabled reason and a visible outcome.
- Permission denied, stale data, expired sessions and concurrent edits are explicit states.
- All displays use locale-aware currency/date/time; time zones stored explicitly.
- UI state simulation via actor switcher and scenario control panel.

## customer-web (41 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-CW-001 | Landing personalized | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-002 | Search global | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-003 | Category browse | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-004 | Product listing | Read/detail and state-aware actions |
| SCR-CW-005 | Product detail | Read/detail and state-aware actions |
| SCR-CW-006 | Service listing | Read/detail and state-aware actions |
| SCR-CW-007 | Service detail | Read/detail and state-aware actions |
| SCR-CW-008 | Professional profile | Read/detail and state-aware actions |
| SCR-CW-009 | Event packages | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-010 | Package detail | Read/detail and state-aware actions |
| SCR-CW-011 | Event wizard basics | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-012 | Event wizard resources | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-013 | Event wizard quote | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-014 | AI event planner | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-015 | Cart unified | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-016 | Cart provider groups | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-017 | Partial checkout selection | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-018 | Checkout address | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-019 | Checkout scheduling | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-020 | Checkout payment simulation | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-021 | Checkout confirmation | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-022 | Order center | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-023 | Order detail | Read/detail and state-aware actions |
| SCR-CW-024 | Live delivery map | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-025 | Substitution approval | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-026 | Cancellation/change request | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-027 | Event workspace overview | Read/detail and state-aware actions |
| SCR-CW-028 | Event timeline | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-029 | Event tasks | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-030 | Event documents | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-031 | Event revisions | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-032 | Event approvals | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-033 | Event team chat | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-034 | Support center | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-035 | Ticket detail | Read/detail and state-aware actions |
| SCR-CW-036 | Profile | Read/detail and state-aware actions |
| SCR-CW-037 | Addresses/map picker | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-038 | Wallet/credits | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-039 | Promotions | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-040 | Notifications | Interactive workflow with validation, permissions and simulator events |
| SCR-CW-041 | Role switcher | Interactive workflow with validation, permissions and simulator events |

## customer-mobile (35 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-CM-001 | Onboarding | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-002 | Guest home | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-003 | Sign in methods | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-004 | OTP verification | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-005 | Location permission | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-006 | Home personalized | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-007 | Global search | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-008 | Category browse | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-009 | Product detail | Read/detail and state-aware actions |
| SCR-CM-010 | Service detail | Read/detail and state-aware actions |
| SCR-CM-011 | Events entry | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-012 | Packages gallery | Read/detail and state-aware actions |
| SCR-CM-013 | Event wizard | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-014 | AI chat text | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-015 | AI voice/image capture | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-016 | AI proposal review | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-017 | Unified cart | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-018 | Provider groups | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-019 | Checkout partial selection | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-020 | Address map picker | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-021 | Schedule picker | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-022 | Payment methods | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-023 | Checkout confirmation | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-024 | Order center | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-025 | Order tracking map | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-026 | Order chat | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-027 | Substitution approval | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-028 | Event workspace | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-029 | Event timeline | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-030 | Event tasks | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-031 | Event revisions | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-032 | Support/chat | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-033 | Wallet/credits | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-034 | Notifications | Interactive workflow with validation, permissions and simulator events |
| SCR-CM-035 | Profile/settings | Read/detail and state-aware actions |

## driver-mobile (20 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-DR-001 | Driver onboarding demo | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-002 | Driver home | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-003 | Availability toggle | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-004 | Offer queue | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-005 | Offer detail | Read/detail and state-aware actions |
| SCR-DR-006 | Assignment accept/decline | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-007 | Active route map | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-008 | Stop detail | Read/detail and state-aware actions |
| SCR-DR-009 | Pickup check-in | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-010 | Pickup evidence | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-011 | Navigation handoff | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-012 | Delivery arrival | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-013 | Delivery verification adapter | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-014 | Delivery evidence | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-015 | Delivery exception | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-016 | Return route | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-017 | Earnings simulation | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-018 | History | Read/detail and state-aware actions |
| SCR-DR-019 | Support | Interactive workflow with validation, permissions and simulator events |
| SCR-DR-020 | Profile/settings | Read/detail and state-aware actions |

## partners-web (25 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-PA-001 | Partner dashboard | Read/detail and state-aware actions |
| SCR-PA-002 | Organization switch | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-003 | Catalog list | Read/detail and state-aware actions |
| SCR-PA-004 | Catalog editor | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-005 | Product variants | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-006 | Inventory overview | Read/detail and state-aware actions |
| SCR-PA-007 | Inventory adjustment | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-008 | Availability calendar | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-009 | Incoming orders | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-010 | Order detail | Read/detail and state-aware actions |
| SCR-PA-011 | Preparation queue | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-012 | Order exceptions | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-013 | Substitution proposals | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-014 | Fulfillment history | Read/detail and state-aware actions |
| SCR-PA-015 | Service catalog | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-016 | Service availability | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-017 | Resource/equipment inventory | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-018 | Bookings inbox | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-019 | Booking detail | Read/detail and state-aware actions |
| SCR-PA-020 | Team permissions | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-021 | Messages | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-022 | Notifications | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-023 | Analytics | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-024 | Organization settings | Interactive workflow with validation, permissions and simulator events |
| SCR-PA-025 | Support | Interactive workflow with validation, permissions and simulator events |

## professionals-web (25 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-PR-001 | Pro onboarding demo | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-002 | Profile editor | Read/detail and state-aware actions |
| SCR-PR-003 | Portfolio | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-004 | Services editor | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-005 | Pricing simulator | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-006 | Calendar | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-007 | Availability rules | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-008 | Booking inbox | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-009 | Booking detail | Read/detail and state-aware actions |
| SCR-PR-010 | Accept/decline | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-011 | Team roster | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-012 | Equipment resources | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-013 | Event assignments | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-014 | Event detail | Read/detail and state-aware actions |
| SCR-PR-015 | Event timeline | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-016 | Task board | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-017 | Check-in/check-out | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-018 | Documents | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-019 | Event change requests | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-020 | Messages | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-021 | History | Read/detail and state-aware actions |
| SCR-PR-022 | Notifications | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-023 | Organization switch | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-024 | Permissions | Interactive workflow with validation, permissions and simulator events |
| SCR-PR-025 | Support | Interactive workflow with validation, permissions and simulator events |

## admin-web (38 views)

| ID | Screen / view | Core behavior |
|---|---|---|
| SCR-AD-001 | Control overview | Read/detail and state-aware actions |
| SCR-AD-002 | Live operations map | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-003 | Orders queue | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-004 | Order detail | Read/detail and state-aware actions |
| SCR-AD-005 | Dispatch board | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-006 | Driver list | Read/detail and state-aware actions |
| SCR-AD-007 | Driver detail | Read/detail and state-aware actions |
| SCR-AD-008 | Route optimization | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-009 | Manual reassignment | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-010 | Delivery exceptions | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-011 | Event operations overview | Read/detail and state-aware actions |
| SCR-AD-012 | Event detail | Read/detail and state-aware actions |
| SCR-AD-013 | Event resource matrix | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-014 | Event revision approvals | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-015 | Professional bookings | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-016 | Partner directory | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-017 | Partner detail | Read/detail and state-aware actions |
| SCR-AD-018 | Catalog moderation | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-019 | User directory | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-020 | User detail | Read/detail and state-aware actions |
| SCR-AD-021 | Role and org permissions | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-022 | Support inbox | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-023 | Ticket detail | Read/detail and state-aware actions |
| SCR-AD-024 | AI agent escalation | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-025 | Notification center | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-026 | Simulation console | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-027 | Scenario runner | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-028 | Virtual clock | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-029 | Fault injection | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-030 | Event journal | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-031 | Audit log | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-032 | Metrics dashboard | Read/detail and state-aware actions |
| SCR-AD-033 | Configuration flags | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-034 | Policy engine | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-035 | Integrations status | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-036 | System health | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-037 | Localization admin | Interactive workflow with validation, permissions and simulator events |
| SCR-AD-038 | Admin profile | Read/detail and state-aware actions |
