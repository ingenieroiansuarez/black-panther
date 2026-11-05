import type {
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
