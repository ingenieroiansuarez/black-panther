import type {
  Actor,
  AuditEvent,
  Booking,
  Delivery,
  DeliveryEvidence,
  InventoryPosition,
  Address,
  Cart,
  CatalogItem,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  ErrorCode,
  EventDetails,
  EventDraft,
  EventRecord,
  EventRevision,
  EventMessage,
  EventState,
  ItemKind,
  NotificationFeed,
  CatalogListing,
  OrderTracking,
  TimelineEntry,
  Wallet,
  ResolutionAction,
  Substitution,
  SupportTicket,
  NewAddress,
  Order,
  Provider,
} from "@bp/contracts";
import type { QuoteLine } from "@bp/domain";

export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly correlationId: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

export interface EventQuote {
  draftId: string;
  lines: QuoteLine[];
  total: { currency: string; minorUnits: number };
  missingFields: EventDraft["missingFields"];
  /** Catalog ids whose quantity (plus what is already in the cart) exceeds the per-line cart limit. */
  overLimit: string[];
  confirmable: boolean;
}

export type FaultKind = "NEXT_REQUEST_TIMEOUT" | "STOCK_DROP";

/**
 * The customer-facing API surface used by web and mobile. M2 ships an in-process mock;
 * M4 swaps in an HTTP client against simulator-api with the same interface (ADR-015).
 */
export interface CustomerApi {
  listProviders(): Promise<Provider[]>;
  listCatalog(kinds?: ItemKind[]): Promise<CatalogItem[]>;
  getItem(id: string): Promise<CatalogItem>;

  getCart(): Promise<Cart>;
  addToCart(itemId: string, quantity?: number): Promise<Cart>;
  updateCartLine(lineId: string, patch: { quantity?: number; selected?: boolean }): Promise<Cart>;
  removeCartLine(lineId: string): Promise<Cart>;

  listAddresses(): Promise<Address[]>;
  addAddress(address: NewAddress): Promise<Address>;

  createCheckout(req: CreateCheckoutSession, idempotencyKey: string): Promise<CheckoutSession>;
  getCheckout(id: string): Promise<CheckoutSession>;
  /** Customer explicitly accepts the available quantity, or removes the line, then the session revalidates. */
  resolveCheckoutIssue(
    id: string,
    lineId: string,
    action: "ACCEPT_AVAILABLE" | "REMOVE"
  ): Promise<CheckoutSession>;
  confirmCheckout(id: string, req: ConfirmCheckout, idempotencyKey: string): Promise<CheckoutSession>;
  cancelCheckout(id: string): Promise<CheckoutSession>;

  listOrders(): Promise<Order[]>;
  getOrder(id: string): Promise<Order>;
  requestOrderCancel(id: string): Promise<Order>;

  saveEventDraft(draft: EventDraft): Promise<EventDraft>;
  getEventDraft(id: string): Promise<EventDraft>;
  newEventDraft(input?: { packageId?: string; locale?: string }): Promise<EventDraft>;
  quoteEventDraft(id: string): Promise<EventQuote>;
  /** Panther AI stand-in: deterministic extraction, never commits anything. */
  draftEventFromPrompt(prompt: string, locale: string): Promise<EventDraft>;
  /** Adds the quoted draft items to the cart. Requires the draft to be confirmable. */
  addEventDraftToCart(id: string): Promise<Cart>;

  /* ---------- M5: substitutions, event workspace, support ---------- */

  /** Substitutions on the customer's orders, newest first. */
  listSubstitutions(): Promise<Substitution[]>;
  /** Approve (revalidates stock and price, then swaps the line) or remove the item. Never silent. */
  decideSubstitution(id: string, approve: boolean, expectedVersion?: number): Promise<Substitution>;

  listEvents(): Promise<EventRecord[]>;
  getEvent(id: string): Promise<EventRecord>;
  listEventRevisions(eventId: string): Promise<EventRevision[]>;
  /** Proposes replacement details against the version the organizer last saw (invariant 4). */
  proposeEventRevision(
    eventId: string,
    input: { baseVersion: number; details: EventDetails; note: string }
  ): Promise<EventRevision>;
  withdrawEventRevision(id: string): Promise<EventRevision>;
  /** Re-proposes a CONFLICT revision on the current version, keeping only the fields it changed. */
  rebaseEventRevision(id: string): Promise<EventRevision>;
  setEventTask(eventId: string, taskId: string, done: boolean): Promise<EventRecord>;

  /* ---------- M5.2: wallet, notifications, event timeline and chat, tracking ---------- */

  /** Simulated credits (spendable later) and refunds (back to the simulated card). */
  getWallet(): Promise<Wallet>;
  /** Derived from the journal: what others did to the customer's records, newest first. */
  listNotifications(): Promise<NotificationFeed>;
  markNotificationsRead(upToSequence: number): Promise<NotificationFeed>;
  getEventTimeline(eventId: string): Promise<TimelineEntry[]>;
  listEventMessages(eventId: string): Promise<EventMessage[]>;
  postEventMessage(eventId: string, body: string): Promise<EventMessage>;
  /** Delivery progress without location history or driver contact details. */
  getOrderTracking(orderId: string): Promise<OrderTracking>;
  /** The bookings behind a service order: what the customer follows instead of delivery steps. */
  listOrderBookings(orderId: string): Promise<Booking[]>;

  listTickets(): Promise<SupportTicket[]>;
  getTicket(id: string): Promise<SupportTicket>;
  /** Panther AI triages the message; it can share status but never moves money or goods. */
  openTicket(input: { orderId: string | null; message: string }): Promise<SupportTicket>;
  replyTicket(id: string, message: string): Promise<SupportTicket>;
  /** The AI answer solved it. */
  markTicketSolved(id: string): Promise<SupportTicket>;
  closeTicket(id: string): Promise<SupportTicket>;
  reopenTicket(id: string, message: string): Promise<SupportTicket>;

  sim: {
    /** The world's virtual "now", so a date the customer picks is checked against the same clock as the engine. */
    clock(): Promise<{ offsetMinutes: number; now: string }>;
    /** Advances every open order one step along its lifecycle (virtual provider/driver actions). */
    advanceOrders(): Promise<Order[]>;
    injectFault(kind: FaultKind): Promise<void>;
    reset(): Promise<void>;
  };
}

/** A driver as the dispatcher sees them. Positions are not modelled until M4 maps. */
export interface DriverStatus {
  actor: Actor;
  online: boolean;
  activeDeliveryId: string | null;
}

/**
 * Operations API for one demo actor (docs/10 "Demo actors"). Every command is authorized for
 * that actor's role and organization inside the adapter, never only in the UI (docs/12), takes
 * the version the client last saw where records can race, and appends to the audit journal.
 */
export interface OpsApi {
  me(): Promise<Actor>;

  /** Orders visible to this actor: their organization's, or all for platform roles. */
  listOrders(): Promise<Order[]>;
  acceptOrder(id: string, expectedVersion?: number): Promise<Order>;
  rejectOrder(id: string, reason: string, expectedVersion?: number): Promise<Order>;
  startPreparing(id: string, expectedVersion?: number): Promise<Order>;
  /** Ready for pickup; creates the delivery for products/rentals, or completes pickup-free orders. */
  markReady(id: string, expectedVersion?: number): Promise<Order>;
  decideCancellation(id: string, approve: boolean, expectedVersion?: number): Promise<Order>;

  listInventory(): Promise<InventoryPosition[]>;
  adjustInventory(itemId: string, onHand: number, expectedVersion: number): Promise<InventoryPosition>;

  listBookings(): Promise<Booking[]>;
  acceptBooking(id: string, expectedVersion?: number): Promise<Booking>;
  declineBooking(id: string, reason: string, expectedVersion?: number): Promise<Booking>;
  checkInBooking(id: string, expectedVersion?: number): Promise<Booking>;
  startBooking(id: string, expectedVersion?: number): Promise<Booking>;
  completeBooking(id: string, expectedVersion?: number): Promise<Booking>;

  listDeliveries(): Promise<Delivery[]>;
  listDrivers(): Promise<DriverStatus[]>;
  /** Dispatcher offers a delivery to a driver; on an assigned delivery this is a reassignment. */
  offerDelivery(id: string, driverId: string, expectedVersion?: number): Promise<Delivery>;
  /** The calling driver's own availability and active job. */
  myStatus(): Promise<DriverStatus>;
  setAvailability(online: boolean): Promise<DriverStatus>;
  acceptOffer(id: string, expectedVersion?: number): Promise<Delivery>;
  declineOffer(id: string, expectedVersion?: number): Promise<Delivery>;
  arriveAtPickup(id: string, expectedVersion?: number): Promise<Delivery>;
  confirmPickup(id: string, note: string, expectedVersion?: number): Promise<Delivery>;
  departPickup(id: string, expectedVersion?: number): Promise<Delivery>;
  arriveAtDropoff(id: string, expectedVersion?: number): Promise<Delivery>;
  /** Drop-off goes through the simulated verification adapter; a failed check cannot complete. */
  completeDelivery(
    id: string,
    verification: NonNullable<DeliveryEvidence["verification"]>,
    note: string,
    expectedVersion?: number
  ): Promise<Delivery>;
  reportException(id: string, reason: string, expectedVersion?: number): Promise<Delivery>;
  startReturn(id: string, expectedVersion?: number): Promise<Delivery>;
  confirmReturned(id: string, expectedVersion?: number): Promise<Delivery>;

  /* ---------- M5 ---------- */

  /** Substitutions on this actor's organization's orders (all for platform roles). */
  listSubstitutions(): Promise<Substitution[]>;
  /** Partner reports a line it cannot fill; Panther AI proposes an alternative for the customer. */
  reportShortage(
    orderId: string,
    itemId: string,
    reason: string,
    expectedVersion?: number
  ): Promise<Substitution>;

  listEvents(): Promise<EventRecord[]>;
  /** Revisions across events, newest first. */
  listEventRevisions(): Promise<EventRevision[]>;
  /** Approval applies atomically if the base version is still current; otherwise CONFLICT. */
  decideEventRevision(id: string, approve: boolean, note: string): Promise<EventRevision>;
  /** Forward steps and hold; cancelling goes through cancelEvent. */
  advanceEvent(id: string, to: EventState): Promise<EventRecord>;
  /** Cancels the event and every order of it still open, with refunds and bookings (ADR-027). */
  cancelEvent(id: string, reason: string): Promise<EventRecord>;
  listEventMessages(eventId: string): Promise<EventMessage[]>;
  /** Events team replies in the event chat (event.operate). */
  postEventMessage(eventId: string, body: string): Promise<EventMessage>;

  listTickets(): Promise<SupportTicket[]>;
  getTicket(id: string): Promise<SupportTicket>;
  assignTicket(id: string, expectedVersion?: number): Promise<SupportTicket>;
  replyTicket(
    id: string,
    message: string,
    waitForCustomer: boolean,
    expectedVersion?: number
  ): Promise<SupportTicket>;
  /** CREDIT is simulated and capped at the order total; only roles with ticket.resolve may issue it. */
  resolveTicket(
    id: string,
    resolution: { action: ResolutionAction; amountMinor?: number; note: string },
    expectedVersion?: number
  ): Promise<SupportTicket>;

  /* ---------- M5.3 ---------- */

  /** Members of the caller's organization (just the caller for platform roles). */
  listTeam(): Promise<Actor[]>;
  /** Every demo actor and provider organization (directory.read: Org Admin, Support). Names only, no contact data. */
  listDirectory(): Promise<{ actors: Actor[]; providers: Provider[] }>;
  /** The caller's organization's listings, including ones switched off (all for platform roles with catalog.read). */
  listListings(): Promise<CatalogListing[]>;
  /** Price and visibility of an own listing; carts keep the price shown when the item was added. */
  updateListing(
    itemId: string,
    patch: { priceMinor?: number; active?: boolean },
    expectedVersion: number
  ): Promise<CatalogListing>;
  /** New work and decisions on the caller's organization's records (partner and professional roles). */
  listNotifications(): Promise<NotificationFeed>;
  markNotificationsRead(upToSequence: number): Promise<NotificationFeed>;

  /** Ordered event journal (newest first), visible to dispatch, support and admins. */
  listAudit(limit?: number): Promise<AuditEvent[]>;

  sim: {
    /** Virtual clock offset in minutes, and the virtual "now". */
    clock(): Promise<{ offsetMinutes: number; now: string }>;
    /** Moves the virtual clock; pending bookings whose start has passed expire. */
    advanceClock(minutes: number): Promise<{ offsetMinutes: number; now: string }>;
    /** Places a fictional Customer A order through the real checkout path (storyboard seed). */
    placeDemoOrder(kind: "DELIVERY" | "BARTENDER"): Promise<Order[]>;
    injectFault(kind: FaultKind): Promise<void>;
    reset(): Promise<void>;
  };
}

export type MockApi = CustomerApi & {
  /** Operations API bound to a demo actor sharing the same simulated state. */
  ops(actorId: string): OpsApi;
};
