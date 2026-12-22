/**
 * Runtime schemas (Zod) for the customer slice. They mirror and extend the seed in
 * contracts/openapi.yaml (see ADR-014). Every mock response is parsed with these schemas,
 * so the prototype cannot drift from the published contract.
 */
import { z } from "zod";

export const Uuid = z.string().uuid();
export const Timestamp = z.string().datetime({ offset: true });

export const ItemKind = z.enum(["PRODUCT", "SERVICE", "RENTAL", "PACKAGE", "CUSTOM"]);
export type ItemKind = z.infer<typeof ItemKind>;

export const Money = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  minorUnits: z.number().int(),
});
export type Money = z.infer<typeof Money>;

export const PriceUnit = z.enum(["UNIT", "HOUR", "FROM"]);
export type PriceUnit = z.infer<typeof PriceUnit>;

export const Provider = z.object({
  id: Uuid,
  name: z.string().min(1),
  /** AUTO confirms bookings immediately, MANUAL needs provider acceptance (REQ-PRO-01). */
  confirmationMode: z.enum(["AUTO", "MANUAL"]),
});
export type Provider = z.infer<typeof Provider>;

export const CatalogItem = z.object({
  id: Uuid,
  kind: ItemKind,
  title: z.string().min(1),
  description: z.string(),
  providerId: Uuid,
  price: Money,
  priceUnit: PriceUnit,
  /** Units available now; null means capacity is checked per time slot instead. */
  available: z.number().int().min(0).nullable(),
  imageUrl: z.string().url().optional(),
});
export type CatalogItem = z.infer<typeof CatalogItem>;

/** A provider's own view of one of its listings (SCR-PA-003/004, SCR-PR-004). Inactive listings are hidden from customers. */
export const CatalogListing = CatalogItem.extend({
  active: z.boolean(),
  version: z.number().int().min(1),
});
export type CatalogListing = z.infer<typeof CatalogListing>;

export const CartLine = z.object({
  id: Uuid,
  itemId: Uuid,
  kind: ItemKind,
  providerId: Uuid,
  quantity: z.number().int().min(1).max(99),
  priceSnapshot: Money,
  selected: z.boolean(),
});
export type CartLine = z.infer<typeof CartLine>;

export const Cart = z.object({
  id: Uuid,
  version: z.number().int().min(0),
  lines: z.array(CartLine),
});
export type Cart = z.infer<typeof Cart>;

export const Address = z.object({
  id: Uuid,
  label: z.string().min(1).max(40),
  line1: z.string().min(1).max(120),
  city: z.string().min(1),
  postalCode: z.string().regex(/^\d{5}$/),
  deliveryNotes: z.string().max(200).optional(),
});
export type Address = z.infer<typeof Address>;
export const NewAddress = Address.omit({ id: true });
export type NewAddress = z.infer<typeof NewAddress>;

export const TimeWindow = z.object({
  kind: z.enum(["ASAP", "SCHEDULED"]),
  start: Timestamp.optional(),
  timeZone: z.literal("America/Los_Angeles"),
});
export type TimeWindow = z.infer<typeof TimeWindow>;

/** Simulated methods only. No real card data is ever accepted (REQ-PAY-01, docs/12). */
export const PaymentMethod = z.enum(["SIM_CARD_OK", "SIM_CARD_DECLINE", "SIM_WALLET"]);
export type PaymentMethod = z.infer<typeof PaymentMethod>;

export const CheckoutState = z.enum([
  "DRAFT",
  "VALIDATING",
  "REQUIRES_ACTION",
  "AWAITING_PAYMENT",
  "PROCESSING",
  "COMPLETED",
  "PARTIALLY_COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export type CheckoutState = z.infer<typeof CheckoutState>;

export const CheckoutIssue = z.object({
  lineId: Uuid,
  code: z.enum(["AVAILABILITY_CHANGED", "OUT_OF_STOCK"]),
  available: z.number().int().min(0),
});
export type CheckoutIssue = z.infer<typeof CheckoutIssue>;

export const FulfillmentGroup = z.object({
  providerId: Uuid,
  lineIds: z.array(Uuid).min(1),
  subtotal: Money,
});
export type FulfillmentGroup = z.infer<typeof FulfillmentGroup>;

export const CheckoutSession = z.object({
  id: Uuid,
  cartId: Uuid,
  mode: z.enum(["COMBINED", "PARTIAL"]),
  state: CheckoutState,
  selectedLineIds: z.array(Uuid).min(1),
  retainedLineIds: z.array(Uuid),
  committedLineIds: z.array(Uuid),
  groups: z.array(FulfillmentGroup),
  issues: z.array(CheckoutIssue),
  total: Money,
  orderIds: z.array(Uuid),
  failureCode: z.string().optional(),
});
export type CheckoutSession = z.infer<typeof CheckoutSession>;

export const CreateCheckoutSession = z.object({
  cartId: Uuid,
  selectedLineIds: z.array(Uuid).min(1),
  mode: z.enum(["COMBINED", "PARTIAL"]),
});
export type CreateCheckoutSession = z.infer<typeof CreateCheckoutSession>;

export const ConfirmCheckout = z.object({
  addressId: Uuid,
  window: TimeWindow,
  paymentMethod: PaymentMethod,
});
export type ConfirmCheckout = z.infer<typeof ConfirmCheckout>;

/** Request bodies for the cart and checkout routes (docs/06 "Cart", "Checkout"). */
export const AddCartLine = z.object({
  itemId: Uuid,
  // More than the per-line maximum is capped by the cart rule, as in the simulator.
  quantity: z.number().int().min(1).optional(),
});
export type AddCartLine = z.infer<typeof AddCartLine>;

export const UpdateCartLine = z
  .object({
    quantity: z.number().int().min(1).max(99).optional(),
    selected: z.boolean().optional(),
  })
  .strict()
  .refine((p) => p.quantity !== undefined || p.selected !== undefined, "Send quantity or selected");
export type UpdateCartLine = z.infer<typeof UpdateCartLine>;

export const ResolveCheckoutIssue = z.object({ action: z.enum(["ACCEPT_AVAILABLE", "REMOVE"]) });
export type ResolveCheckoutIssue = z.infer<typeof ResolveCheckoutIssue>;

export const DecideCancellation = z.object({ approve: z.boolean() });
export type DecideCancellation = z.infer<typeof DecideCancellation>;

/* M6.4 request bodies: partner, professional, dispatch and driver commands. */
export const ReasonBody = z.object({ reason: z.string().max(2000) });
export type ReasonBody = z.infer<typeof ReasonBody>;
export const NoteBody = z.object({ note: z.string().max(2000) });
export type NoteBody = z.infer<typeof NoteBody>;
export const AdjustInventory = z.object({ onHand: z.number().int() });
export type AdjustInventory = z.infer<typeof AdjustInventory>;
export const OfferDelivery = z.object({ driverId: Uuid });
export type OfferDelivery = z.infer<typeof OfferDelivery>;
export const DriverAvailability = z.object({ online: z.boolean() });
export type DriverAvailability = z.infer<typeof DriverAvailability>;
export const CompleteDelivery = z.object({
  verification: z.enum(["SIM_PASSED", "SIM_FAILED", "NOT_REQUIRED"]),
  note: z.string().max(2000),
});
export type CompleteDelivery = z.infer<typeof CompleteDelivery>;

/* M6.4b request bodies: a store reports a short item; the customer answers the proposal. */
export const ReportShortage = z.object({ itemId: Uuid, reason: z.string().max(2000) });
export type ReportShortage = z.infer<typeof ReportShortage>;
export const DecideSubstitution = z.object({ approve: z.boolean() });
export type DecideSubstitution = z.infer<typeof DecideSubstitution>;

export const OrderState = z.enum([
  "CREATED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "FULFILLING",
  "FULFILLED",
  "REJECTED",
  "CANCEL_REQUESTED",
  "CANCELLED",
  "CANCEL_DENIED",
  "FULFILLMENT_FAILED",
]);
export type OrderState = z.infer<typeof OrderState>;

export const OrderLine = z.object({
  itemId: Uuid,
  kind: ItemKind,
  title: z.string(),
  quantity: z.number().int().min(1),
  unitPrice: Money,
});
export type OrderLine = z.infer<typeof OrderLine>;

export const OrderTransition = z.object({
  state: OrderState,
  at: Timestamp,
  actor: z.enum(["CUSTOMER", "PROVIDER", "SYSTEM"]),
});
export type OrderTransition = z.infer<typeof OrderTransition>;

export const Order = z.object({
  id: Uuid,
  checkoutId: Uuid,
  providerId: Uuid,
  state: OrderState,
  version: z.number().int().min(1),
  lines: z.array(OrderLine).min(1),
  total: Money,
  addressId: Uuid,
  window: TimeWindow,
  createdAt: Timestamp,
  history: z.array(OrderTransition).min(1),
});
export type Order = z.infer<typeof Order>;

export const EventDraftItem = z.object({
  kind: ItemKind,
  referenceId: Uuid,
  quantity: z.number().int().min(1),
  note: z.string().optional(),
});
export type EventDraftItem = z.infer<typeof EventDraftItem>;

/** Canonical event representation shared by the wizard and Panther AI (REQ-EVT-01). */
export const EventDraft = z.object({
  id: Uuid,
  schemaVersion: z.literal(1),
  title: z.string().max(80),
  locale: z.string(),
  dateTime: Timestamp.optional(),
  timeZone: z.literal("America/Los_Angeles"),
  durationHours: z.number().int().min(1).max(12),
  guestCount: z.number().int().min(1).max(500).optional(),
  venue: z.string().max(120).optional(),
  theme: z.string().max(80).optional(),
  items: z.array(EventDraftItem),
  assumptions: z.array(z.string()),
  missingFields: z.array(z.enum(["title", "dateTime", "guestCount", "venue"])),
  source: z.enum(["WIZARD", "AI"]),
});
export type EventDraft = z.infer<typeof EventDraft>;

export const ErrorCode = z.enum([
  "AUTH_REQUIRED",
  "FORBIDDEN_SCOPE",
  "RESOURCE_NOT_FOUND",
  "VERSION_CONFLICT",
  "INVALID_TRANSITION",
  "AVAILABILITY_CHANGED",
  "BOOKING_CONFLICT",
  "SUBSTITUTION_APPROVAL_REQUIRED",
  "PAYMENT_SIMULATED_DECLINE",
  "IDEMPOTENCY_CONFLICT",
  "RATE_LIMITED",
  "DEPENDENCY_UNAVAILABLE",
  "VALIDATION_FAILED",
  "INTERNAL_ERROR",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorEnvelope = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    correlationId: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

/** Liveness and readiness of the production API (M6.1). */
export const HealthStatus = z.object({
  status: z.literal("UP"),
  checks: z.record(z.literal("UP")).optional(),
});
export type HealthStatus = z.infer<typeof HealthStatus>;

/**
 * What the API measured (GET /v1/admin/metrics, ADR-034): one instance's request counts and latency
 * per route template since it started, its live-feed counts, and the database-wide outbox backlog and
 * dead letters. Route templates, topics, error names and counts only: no personal data.
 */
export const OpsMetrics = z.object({
  startedAt: Timestamp,
  http: z.array(
    z.object({
      method: z.string(),
      route: z.string(),
      flow: z.string(),
      calls: z.number().int().min(0),
      serverErrors: z.number().int().min(0),
      p50Ms: z.number().min(0),
      p95Ms: z.number().min(0),
    })
  ),
  events: z.object({
    published: z.number().int().min(0),
    retryRounds: z.number().int().min(0),
    deadLettered: z.number().int().min(0),
    deliveryLagP50Ms: z.number().min(0),
    deliveryLagP95Ms: z.number().min(0),
  }),
  outbox: z.object({
    unpublished: z.number().int().min(0),
    oldestUnpublishedAgeMs: z.number().min(0).nullable(),
    deadLetters: z.number().int().min(0),
    recentDeadLetters: z.array(
      z.object({
        position: z.number().int().min(1),
        eventId: Uuid,
        topic: z.string(),
        errorName: z.string(),
        attempts: z.number().int().min(1),
        deadLetteredAt: Timestamp,
      })
    ),
  }),
});
export type OpsMetrics = z.infer<typeof OpsMetrics>;

/* ---------- M3 operations (docs/04, docs/05) ---------- */

export const Role = z.enum([
  "CUSTOMER",
  "PARTNER_STAFF",
  "PROFESSIONAL",
  "DRIVER",
  "DISPATCHER",
  "SUPPORT_AGENT",
  "ORG_ADMIN",
]);
export type Role = z.infer<typeof Role>;

/** A fictional demo identity with one membership (docs/10 "Demo actors"). */
export const Actor = z.object({
  id: Uuid,
  name: z.string(),
  role: Role,
  /** Organization the membership is scoped to; null for platform roles and customers. */
  organizationId: Uuid.nullable(),
});
export type Actor = z.infer<typeof Actor>;

/* ---------- M6.2 identity (docs/06 Identity) ---------- */

/** A role a user holds, scoped to an organization or (null) to the platform. */
export const Membership = z.object({
  id: Uuid,
  role: Role,
  organizationId: Uuid.nullable(),
  organizationName: z.string().nullable(),
});
export type Membership = z.infer<typeof Membership>;

/** The signed-in user and the membership they are acting in. `actor` is what authorization uses. */
export const Me = z.object({
  user: z.object({ id: Uuid, name: z.string() }),
  membership: Membership,
  actor: Actor,
});
export type Me = z.infer<typeof Me>;

/** Development sign-in names a seeded user; a real provider adds its own credentials (ADR-026 §6). */
export const CreateSession = z
  .object({
    provider: z.literal("dev"),
    userId: Uuid,
    membershipId: Uuid.optional(),
    /** The shared demo access code, when the deployment sets one (ADR-030). */
    accessCode: z.string().min(1).max(200).optional(),
  })
  .strict();
export type CreateSession = z.infer<typeof CreateSession>;

/**
 * A way to sign in that the API offers now (GET /auth/methods), so apps show only working choices.
 * The development provider lists the seeded demo accounts; it is refused in production (ADR-028).
 */
export const SignInMethod = z.object({
  provider: z.literal("dev"),
  /** The deployment asks for a shared demo access code before a demo account signs in (ADR-030). */
  accessCodeRequired: z.boolean().optional(),
  accounts: z.array(z.object({ userId: Uuid, name: z.string(), role: Role })),
});
export type SignInMethod = z.infer<typeof SignInMethod>;

/** The bearer token is returned once and stored only as a hash. */
export const SessionGrant = z.object({ token: z.string().min(32), expiresAt: z.string().datetime(), me: Me });
export type SessionGrant = z.infer<typeof SessionGrant>;

export const SwitchContext = z.object({ membershipId: Uuid }).strict();

/** Units on hand now; null when capacity is checked per time slot. A hidden listing counts as 0. */
export const ItemAvailability = z.object({ itemId: Uuid, available: z.number().int().min(0).nullable() });
export type ItemAvailability = z.infer<typeof ItemAvailability>;

export const UpdateListing = z
  .object({ priceMinor: z.number().int().optional(), active: z.boolean().optional() })
  .strict();

export const DeliveryState = z.enum([
  "CREATED",
  "UNASSIGNED",
  "ASSIGNED",
  "AT_PICKUP",
  "PICKED_UP",
  "IN_TRANSIT",
  "AT_DROPOFF",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURNING",
  "RETURNED",
]);
export type DeliveryState = z.infer<typeof DeliveryState>;

export const Assignment = z.object({
  id: Uuid,
  driverId: Uuid,
  revision: z.number().int().min(1),
  status: z.enum(["OFFERED", "ACCEPTED", "DECLINED", "REVOKED"]),
  at: Timestamp,
  byActorId: Uuid,
});
export type Assignment = z.infer<typeof Assignment>;

export const DeliveryEvidence = z.object({
  kind: z.enum(["PICKUP", "DROPOFF", "EXCEPTION"]),
  note: z.string().max(280),
  /** Result of the simulated verification adapter at drop-off; never a real ID check. */
  verification: z.enum(["SIM_PASSED", "SIM_FAILED", "NOT_REQUIRED"]).optional(),
  at: Timestamp,
});
export type DeliveryEvidence = z.infer<typeof DeliveryEvidence>;

export const Delivery = z.object({
  id: Uuid,
  orderId: Uuid,
  providerId: Uuid,
  state: DeliveryState,
  version: z.number().int().min(1),
  driverId: Uuid.nullable(),
  /** Job snapshot for the driver: drop-off address and unit count only (no customer identity). */
  dropoff: Address.pick({ line1: true, city: true, postalCode: true, deliveryNotes: true }),
  itemCount: z.number().int().min(1),
  assignments: z.array(Assignment),
  evidence: z.array(DeliveryEvidence),
  failureReason: z.string().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Delivery = z.infer<typeof Delivery>;

export const BookingState = z.enum([
  "REQUESTED",
  "PENDING_ACCEPTANCE",
  "CONFIRMED",
  "DECLINED",
  "EXPIRED",
  "CHECKED_IN",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "DISPUTED",
]);
export type BookingState = z.infer<typeof BookingState>;

export const Booking = z.object({
  id: Uuid,
  orderId: Uuid,
  providerId: Uuid,
  itemId: Uuid,
  title: z.string(),
  hours: z.number().int().min(1),
  start: Timestamp,
  end: Timestamp,
  state: BookingState,
  version: z.number().int().min(1),
  declineReason: z.string().optional(),
  createdAt: Timestamp,
});
export type Booking = z.infer<typeof Booking>;

export const InventoryPosition = z.object({
  itemId: Uuid,
  providerId: Uuid,
  title: z.string(),
  onHand: z.number().int().min(0),
  version: z.number().int().min(1),
});
export type InventoryPosition = z.infer<typeof InventoryPosition>;

/** Transition event shape from docs/05 ("Transition event shape"). */
export const AuditEvent = z.object({
  eventId: Uuid,
  sequence: z.number().int().min(1),
  aggregateType: z.enum([
    "ORDER",
    "DELIVERY",
    "BOOKING",
    "INVENTORY",
    "SIMULATION",
    "SUBSTITUTION",
    "EVENT",
    "EVENT_REVISION",
    "TICKET",
    "CATALOG",
  ]),
  aggregateId: z.string(),
  aggregateVersion: z.number().int().min(0),
  eventType: z.string(),
  actorId: Uuid,
  organizationId: Uuid.nullable(),
  occurredAt: Timestamp,
  correlationId: z.string(),
  payload: z.record(z.unknown()),
});
export type AuditEvent = z.infer<typeof AuditEvent>;

/* ---------- M5 domains: substitutions, event workspace and revisions, support (docs/04, docs/05) ---------- */

export const SubstitutionState = z.enum([
  "DETECTED",
  "PROPOSED",
  "AWAITING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
]);
export type SubstitutionState = z.infer<typeof SubstitutionState>;

/** A short item on an order and the alternative Panther AI proposes; never applied without approval (REQ-SUB-01). */
export const Substitution = z.object({
  id: Uuid,
  orderId: Uuid,
  providerId: Uuid,
  originalItemId: Uuid,
  originalTitle: z.string(),
  originalUnitPrice: Money,
  quantity: z.number().int().min(1),
  /** null when no suitable alternative is in stock: the customer can only remove the item. */
  proposedItemId: Uuid.nullable(),
  proposedTitle: z.string().nullable(),
  proposedUnitPrice: Money.nullable(),
  /** i18n keys explaining the suggestion (deterministic, no model output). */
  rationale: z.array(z.string()),
  reason: z.string().max(280),
  state: SubstitutionState,
  version: z.number().int().min(1),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  decidedAt: Timestamp.optional(),
});
export type Substitution = z.infer<typeof Substitution>;

export const EventState = z.enum([
  "DRAFT",
  "QUOTED",
  "CONFIRMED",
  "PREPARING",
  "LIVE",
  "COMPLETED",
  "CANCELLED",
  "ON_HOLD",
]);
export type EventState = z.infer<typeof EventState>;

/** The editable part of an event; a revision proposes a full replacement of these fields. */
export const EventDetails = z.object({
  title: z.string().min(1).max(80),
  dateTime: Timestamp,
  durationHours: z.number().int().min(1).max(12),
  guestCount: z.number().int().min(1).max(500),
  venue: z.string().min(1).max(120),
  items: z.array(EventDraftItem).min(1),
});
export type EventDetails = z.infer<typeof EventDetails>;

export const EventTask = z.object({
  id: Uuid,
  /** i18n key for the task label. */
  key: z.string(),
  done: z.boolean(),
  doneAt: Timestamp.optional(),
});
export type EventTask = z.infer<typeof EventTask>;

/** Event workspace (docs/04 `Event`): created when an event draft's lines are checked out. */
export const EventRecord = z.object({
  id: Uuid,
  ownerId: Uuid,
  draftId: Uuid,
  orderIds: z.array(Uuid),
  state: EventState,
  /** Applied revision number; revisions must be proposed against the current version (invariant 4). */
  version: z.number().int().min(1),
  details: EventDetails,
  quoteTotal: Money,
  tasks: z.array(EventTask),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type EventRecord = z.infer<typeof EventRecord>;

export const RevisionState = z.enum([
  "PROPOSED",
  "REVIEWING",
  "APPROVED",
  "REJECTED",
  "WITHDRAWN",
  "APPLIED",
  "CONFLICT",
]);
export type RevisionState = z.infer<typeof RevisionState>;

export const RevisionImpact = z.object({
  quoteBefore: Money,
  quoteAfter: Money,
  guestDelta: z.number().int(),
  durationDelta: z.number().int(),
  timeChanged: z.boolean(),
  venueChanged: z.boolean(),
  itemsChanged: z.boolean(),
  /** Providers whose lines change; they are notified when the revision applies. */
  affectedProviderIds: z.array(Uuid),
});
export type RevisionImpact = z.infer<typeof RevisionImpact>;

export const EventRevision = z.object({
  id: Uuid,
  eventId: Uuid,
  baseVersion: z.number().int().min(1),
  state: RevisionState,
  proposedBy: Uuid,
  details: EventDetails,
  impact: RevisionImpact,
  note: z.string().max(280),
  decidedBy: Uuid.optional(),
  decisionNote: z.string().max(280).optional(),
  appliedVersion: z.number().int().min(2).optional(),
  /** Set on a revision created by rebasing a conflicted one. */
  rebasedFrom: Uuid.optional(),
  createdAt: Timestamp,
  decidedAt: Timestamp.optional(),
});
export type EventRevision = z.infer<typeof EventRevision>;

export const TicketState = z.enum([
  "OPEN",
  "TRIAGED",
  "ASSIGNED",
  "WAITING_CUSTOMER",
  "WAITING_PROVIDER",
  "RESOLVED",
  "CLOSED",
  "REOPENED",
]);
export type TicketState = z.infer<typeof TicketState>;

export const TicketCategory = z.enum(["ORDER_STATUS", "MISSING_ITEM", "DAMAGED", "BOOKING", "OTHER"]);
export type TicketCategory = z.infer<typeof TicketCategory>;

export const TicketMessage = z.object({
  id: Uuid,
  author: z.enum(["CUSTOMER", "AI", "AGENT", "SYSTEM"]),
  authorId: Uuid.nullable(),
  /** Plain text, or an i18n key when `keyed` (AI and system messages). */
  body: z.string().min(1).max(1000),
  keyed: z.boolean(),
  /** Values for a keyed message's placeholders. */
  params: z.record(z.string()).optional(),
  at: Timestamp,
});
export type TicketMessage = z.infer<typeof TicketMessage>;

export const ResolutionAction = z.enum(["CREDIT", "REDELIVERY", "NO_ACTION"]);
export type ResolutionAction = z.infer<typeof ResolutionAction>;

export const SupportTicket = z.object({
  id: Uuid,
  customerId: Uuid,
  orderId: Uuid.nullable(),
  category: TicketCategory,
  state: TicketState,
  version: z.number().int().min(1),
  assigneeId: Uuid.nullable(),
  /** Panther AI triage: suggests, never performs an irreversible action (FLOW-007). */
  ai: z.object({
    category: TicketCategory,
    suggestion: z.enum(["SHARE_STATUS", "HUMAN_REVIEW"]),
    requiresHuman: z.boolean(),
  }),
  messages: z.array(TicketMessage).min(1),
  resolution: z
    .object({
      action: ResolutionAction,
      amount: Money.nullable(),
      note: z.string().max(280),
      byActorId: Uuid,
      at: Timestamp,
    })
    .nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type SupportTicket = z.infer<typeof SupportTicket>;

/* ---------- M5.2: wallet, notifications, event timeline and team chat, tracking ---------- */

/**
 * Simulated wallet (docs/12: never a real transfer). CREDIT adds to the balance and DEBIT (paying
 * with the demo wallet) takes from it. REFUND is shown for transparency and goes back to the
 * simulated card, so it does not change the balance; money paid from the wallet comes back as CREDIT.
 */
export const WalletEntry = z.object({
  id: Uuid,
  kind: z.enum(["CREDIT", "REFUND", "DEBIT"]),
  amount: Money,
  source: z.object({ type: z.enum(["TICKET", "ORDER", "CHECKOUT"]), id: Uuid }),
  /** i18n key explaining the entry. */
  reasonKey: z.string(),
  at: Timestamp,
});
export type WalletEntry = z.infer<typeof WalletEntry>;

export const Wallet = z.object({
  balance: Money,
  entries: z.array(WalletEntry),
});
export type Wallet = z.infer<typeof Wallet>;

/** Customer notification, derived from the audit journal (one source of truth). */
export const Notification = z.object({
  id: Uuid,
  sequence: z.number().int().min(1),
  /** i18n key suffix under `notify.` */
  type: z.string(),
  aggregateType: z.enum([
    "ORDER",
    "SUBSTITUTION",
    "EVENT",
    "EVENT_REVISION",
    "TICKET",
    "BOOKING",
    "DELIVERY",
  ]),
  aggregateId: Uuid,
  /** App-relative link to the record, e.g. `/orders/{id}`. */
  href: z.string(),
  params: z.record(z.string()),
  at: Timestamp,
  read: z.boolean(),
});
export type Notification = z.infer<typeof Notification>;

export const NotificationFeed = z.object({
  unread: z.number().int().min(0),
  items: z.array(Notification),
});
export type NotificationFeed = z.infer<typeof NotificationFeed>;

/** Marks every notification up to and including this sequence as read; read state only moves forward. */
export const MarkNotificationsRead = z.object({ upToSequence: z.number().int().min(0) });
export type MarkNotificationsRead = z.infer<typeof MarkNotificationsRead>;

export const TimelineEntry = z.object({
  sequence: z.number().int().min(1),
  /** i18n key suffix under `timeline.` */
  type: z.string(),
  aggregateType: z.enum(["ORDER", "EVENT", "EVENT_REVISION", "SUBSTITUTION"]),
  aggregateId: Uuid,
  by: z.enum(["ORGANIZER", "TEAM", "PROVIDER", "SYSTEM"]),
  at: Timestamp,
});
export type TimelineEntry = z.infer<typeof TimelineEntry>;

export const EventMessage = z.object({
  id: Uuid,
  eventId: Uuid,
  author: z.enum(["ORGANIZER", "TEAM"]),
  authorId: Uuid,
  body: z.string().min(1).max(1000),
  at: Timestamp,
});
export type EventMessage = z.infer<typeof EventMessage>;

/* M6.5a request bodies: event drafts, the event checklist and chat, and the events team's moves. */
export const NewEventDraft = z.object({
  packageId: Uuid.optional(),
  locale: z.string().min(2).max(20).optional(),
});
export type NewEventDraft = z.infer<typeof NewEventDraft>;
/** Only the first 500 characters are read (the rule-based stand-in for Panther AI). */
export const DraftFromPrompt = z.object({ prompt: z.string().max(4000), locale: z.string().min(2).max(20) });
export type DraftFromPrompt = z.infer<typeof DraftFromPrompt>;
export const SetEventTask = z.object({ done: z.boolean() });
export type SetEventTask = z.infer<typeof SetEventTask>;
/** Trimmed; must not be blank and is limited to 1000 characters after trimming. */
export const PostEventMessage = z.object({ body: z.string().max(4000) });
export type PostEventMessage = z.infer<typeof PostEventMessage>;
export const AdvanceEvent = z.object({ to: EventState });
export type AdvanceEvent = z.infer<typeof AdvanceEvent>;

/* M6.5b request bodies: event revisions. */
/** `details` is checked against EventDetails by the command, so a bad field is a VALIDATION_FAILED with its path. */
export const ProposeEventRevision = z.object({
  baseVersion: z.number().int().min(1),
  details: z.record(z.string(), z.unknown()),
  /** Trimmed and cut to 280 characters. */
  note: z.string().max(2000),
});
export type ProposeEventRevision = z.infer<typeof ProposeEventRevision>;
/** Rejecting needs a note; it is trimmed and cut to 280 characters. */
export const DecideEventRevision = z.object({ approve: z.boolean(), note: z.string().max(2000) });
export type DecideEventRevision = z.infer<typeof DecideEventRevision>;

/* M6.5c1 request bodies: support tickets. Messages are trimmed, must not be blank and are cut to 1000 characters. */
export const OpenTicket = z.object({ orderId: Uuid.nullable().optional(), message: z.string().max(4000) });
export type OpenTicket = z.infer<typeof OpenTicket>;
export const TicketMessageBody = z.object({ message: z.string().max(4000) });
export type TicketMessageBody = z.infer<typeof TicketMessageBody>;
export const AgentTicketReply = z.object({ message: z.string().max(4000), waitForCustomer: z.boolean() });
export type AgentTicketReply = z.infer<typeof AgentTicketReply>;
/** A CREDIT needs `amountMinor`; the note is required, trimmed and cut to 280 characters. */
export const ResolveTicket = z.object({
  action: ResolutionAction,
  amountMinor: z.number().int().optional(),
  note: z.string().max(2000),
});
export type ResolveTicket = z.infer<typeof ResolveTicket>;

/** What the customer may see of a delivery: no driver location history, no contact details. */
export const OrderTracking = z.object({
  orderId: Uuid,
  deliveryState: DeliveryState.nullable(),
  /** Demo driver display name only. */
  driverName: z.string().nullable(),
  /** 0..1 along the route, simulated from the delivery state. */
  progress: z.number().min(0).max(1),
  updatedAt: Timestamp,
});
export type OrderTracking = z.infer<typeof OrderTracking>;
