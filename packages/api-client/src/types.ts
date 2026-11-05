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
  EventDraft,
  ItemKind,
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

  sim: {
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
