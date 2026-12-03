import {
  Actor,
  Address,
  AuditEvent,
  Booking,
  Cart,
  CatalogItem,
  CatalogListing,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  EventDetails,
  EventDraft,
  EventRecord,
  EventRevision,
  EventMessage,
  Delivery,
  Notification,
  NotificationFeed,
  OrderTracking,
  TimelineEntry,
  Wallet,
  WalletEntry,
  InventoryPosition,
  Substitution,
  SupportTicket,
  TicketMessage,
  NewAddress,
  Order,
  type ItemKind,
} from "@bp/contracts";
import {
  MAX_QTY,
  addLine,
  assertCheckoutTransition,
  estimateEventNeeds,
  findIssues,
  orderGroups,
  draftCartConflicts,
  isEventClosed,
  cartTotal,
  isConfirmable,
  isDomainError,
  isTerminal,
  LA,
  missingFields,
  nextSimulatedState,
  parseEventPrompt,
  quoteEvent,
  removeCommitted,
  removeLine,
  startCheckout,
  transitionOrder,
  updateLine,
  canRequestCancel,
  assertBookingTransition,
  assertDeliveryTransition,
  planListingUpdate,
  assertVersion,
  authorize,
  findBookingConflict,
  can,
  type OpsAction,
  multiply,
  sum,
  SUBSTITUTION_TTL_MINUTES,
  SHORTAGE_ORDER_STATES,
  CLOSED_ORDER_STATES,
  trackingProgress,
  assertSubstitutionTransition,
  suggestSubstitute,
  EVENT_TASK_KEYS,
  acceptsRevisions,
  assertEventTransition,
  assertRevisionTransition,
  revisionImpact,
  assertTicketTransition,
  triageSupportMessage,
  assertCreditWithinOrder,
  planBookingChange,
  planEventCancellation,
  needsDelivery,
  orderPathForBookings,
  recipientCheckRequired,
  REFUNDED_ENDINGS,
  remainingPath,
} from "@bp/domain";
import type { z } from "zod";
import {
  ACTOR,
  ACTORS,
  CATALOG,
  ESTIMATOR_REFS,
  ITEM,
  PACKAGE_TEMPLATES,
  PROVIDERS,
  SEED_ADDRESSES,
  SIMILAR_ITEMS,
} from "./seed";
import {
  ApiError,
  type CustomerApi,
  type DriverStatus,
  type EventQuote,
  type FaultKind,
  type MockApi,
  type OpsApi,
} from "./types";

/** The in-process engine; simulator-api also reads its state for snapshots and replay parity. */
export type MockEngine = MockApi & { exportState(): string };

export interface MockStorage {
  load(): string | null;
  save(state: string): void;
}

export interface MockApiOptions {
  /** Seed for deterministic ids. */
  seed?: number;
  /** Simulated network latency in ms (0 in tests). */
  latencyMs?: number;
  now?: () => Date;
  storage?: MockStorage;
}

interface State {
  v: 7;
  counter: number;
  stock: Record<string, number | null>;
  cart: Cart;
  addresses: Address[];
  checkouts: Record<string, CheckoutSession>;
  /** Idempotency-Key -> { request fingerprint, checkout id } */
  idem: Record<string, { fp: string; id: string }>;
  orders: Record<string, Order>;
  drafts: Record<string, EventDraft>;
  faults: FaultKind[];
  /* M3 operations */
  deliveries: Record<string, Delivery>;
  bookings: Record<string, Booking>;
  inventoryVersion: Record<string, number>;
  driversOnline: Record<string, boolean>;
  audit: AuditEvent[];
  clockOffsetMinutes: number;
  /* M5 */
  substitutions: Record<string, Substitution>;
  events: Record<string, EventRecord>;
  revisions: Record<string, EventRevision>;
  /** Details each revision was proposed against, for field-level rebase. */
  revisionBases: Record<string, EventDetails>;
  /** Cart line id -> event draft it came from, so checkout can open the event workspace. */
  draftLines: Record<string, string>;
  tickets: Record<string, SupportTicket>;
  /* M5.2 */
  wallet: WalletEntry[];
  /** Highest journal sequence the customer has marked as read. */
  notifyReadSeq: number;
  eventMessages: Record<string, EventMessage[]>;
  /** Orders paid with the demo wallet: their refunds return to the wallet as credit. */
  walletPaid: Record<string, true>;
  /* M5.3 */
  /** Provider edits to seed listings: price and visibility, with a version for concurrent edits. */
  listings: Record<string, { priceMinor: number; active: boolean; version: number }>;
  /** Highest journal sequence each ops actor has marked as read. */
  opsReadSeq: Record<string, number>;
}

const M5_EMPTY = () => ({
  substitutions: {},
  events: {},
  revisions: {},
  revisionBases: {},
  draftLines: {},
  tickets: {},
});
const M52_EMPTY = () => ({
  wallet: [] as WalletEntry[],
  notifyReadSeq: 0,
  eventMessages: {},
  walletPaid: {} as Record<string, true>,
});

const M53_EMPTY = () => ({
  listings: {} as State["listings"],
  opsReadSeq: {} as Record<string, number>,
});

function uuidFrom(seed: number, n: number): string {
  const hex = (seed * 1_000_003 + n).toString(16).padStart(12, "0").slice(-12);
  return `e0000000-0000-4000-8000-${hex}`;
}

function initialState(seed: number): State {
  return {
    v: 7,
    counter: 0,
    stock: Object.fromEntries(CATALOG.map((c) => [c.id, c.available])),
    cart: { id: uuidFrom(seed, 0), version: 0, lines: [] },
    addresses: structuredClone(SEED_ADDRESSES),
    checkouts: {},
    idem: {},
    orders: {},
    drafts: {},
    faults: [],
    deliveries: {},
    bookings: {},
    inventoryVersion: Object.fromEntries(CATALOG.map((c) => [c.id, 1])),
    driversOnline: { [ACTOR.driverA]: true, [ACTOR.driverB]: false },
    audit: [],
    clockOffsetMinutes: 0,
    ...M5_EMPTY(),
    ...M52_EMPTY(),
    ...M53_EMPTY(),
  };
}

/**
 * In-process, deterministic implementation of CustomerApi. All mutations go through domain
 * functions; all responses are validated against @bp/contracts schemas before returning.
 * State can be persisted for demo continuity but is not a system of record (ADR-012/015).
 */
export function createMockApi(opts: MockApiOptions = {}): MockEngine {
  const seed = opts.seed ?? 1;
  const latency = opts.latencyMs ?? 0;
  const realNow = opts.now ?? (() => new Date());
  /** Virtual clock: real (or injected) time plus the simulation offset. */
  const now = () => new Date(realNow().getTime() + s.clockOffsetMinutes * 60_000);
  let s: State = load() ?? initialState(seed);
  let correlation = 0;

  function load(): State | null {
    try {
      const raw = opts.storage?.load();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Omit<State, "v"> & { v: number };
      // Older worlds gain the empty collections added since, so saved demo and simulator state keeps loading.
      if (parsed?.v === 4) return { ...M5_EMPTY(), ...M52_EMPTY(), ...M53_EMPTY(), ...parsed, v: 7 };
      if (parsed?.v === 5) return { ...M52_EMPTY(), ...M53_EMPTY(), ...parsed, v: 7 };
      if (parsed?.v === 6) return { ...M53_EMPTY(), ...parsed, v: 7 };
      return parsed?.v === 7 ? (parsed as State) : null;
    } catch {
      return null;
    }
  }
  const persist = () => {
    try {
      opts.storage?.save(JSON.stringify(s));
    } catch {
      /* storage unavailable; continue in memory */
    }
  };
  const newId = () => uuidFrom(seed, ++s.counter);
  const cid = () => `corr-${seed}-${++correlation}`;
  const iso = () => now().toISOString();
  const item = (id: string): CatalogItem | undefined => {
    const c = CATALOG.find((x) => x.id === id);
    if (!c) return undefined;
    const l = s.listings[c.id];
    return {
      ...c,
      ...(l ? { price: { ...c.price, minorUnits: l.priceMinor } } : {}),
      available: s.stock[c.id] ?? null,
    };
  };
  /** Listings a provider switched off are hidden from customers and cannot be bought. */
  const isActive = (id: string) => s.listings[id]?.active ?? true;
  /** Stock as checkout sees it: a listing switched off counts as sold out. */
  const availableFor = (id: string) => (isActive(id) ? (s.stock[id] ?? null) : 0);
  /**
   * Drafted drinks follow the shelf: a sold-out or hidden bottle is swapped for a similar one in
   * stock, so an AI or package draft never proposes what checkout would refuse.
   */
  const onTheShelf = (est: { items: EventDraft["items"]; assumptions: string[] }) => {
    let swapped = false;
    const items = est.items.map((it) => {
      const enough = (id: string) => {
        const have = availableFor(id);
        return have === null || have >= it.quantity;
      };
      if (it.kind !== "PRODUCT" || enough(it.referenceId)) return it;
      const alt = (SIMILAR_ITEMS[it.referenceId] ?? []).find(enough);
      if (!alt) return it;
      swapped = true;
      return { ...it, referenceId: alt };
    });
    return {
      items,
      assumptions: swapped ? [...est.assumptions, "estimate.swappedForStock"] : est.assumptions,
    };
  };
  const listing = (id: string): CatalogListing => {
    const it = item(id)!;
    return { ...it, active: isActive(id), version: s.listings[id]?.version ?? 1 };
  };
  const fail = (
    code: ConstructorParameters<typeof ApiError>[0],
    message: string,
    details?: Record<string, unknown>
  ): never => {
    throw new ApiError(code, message, cid(), details);
  };

  /** Wraps every call: latency, injected faults, domain error mapping, contract validation. */
  async function call<T>(schema: z.ZodType<T> | null, fn: () => T): Promise<T> {
    // The fault is claimed when the request starts, so calls already in flight at injection
    // time cannot consume it: "next request" means the next one the user triggers.
    const fault = s.faults.indexOf("NEXT_REQUEST_TIMEOUT");
    if (fault >= 0) {
      s.faults.splice(fault, 1);
      persist();
    }
    if (latency) await new Promise((r) => setTimeout(r, latency));
    if (fault >= 0) fail("DEPENDENCY_UNAVAILABLE", "Simulated timeout. Nothing was changed; please retry.");
    const snapshot = JSON.stringify(s);
    try {
      const out = fn();
      persist();
      return schema ? schema.parse(out) : out;
    } catch (e) {
      s = JSON.parse(snapshot) as State; // all-or-nothing
      if (isDomainError(e)) throw new ApiError(e.code, e.message, cid(), e.details);
      throw e;
    }
  }

  /** Draft items whose quantity, merged with the same item already in the cart, exceeds MAX_QTY. */
  const overCartLimit = (items: EventDraft["items"]): string[] => {
    const wanted = new Map<string, number>();
    for (const it of items) wanted.set(it.referenceId, (wanted.get(it.referenceId) ?? 0) + it.quantity);
    return [...wanted]
      .filter(([ref, q]) => q + (s.cart.lines.find((l) => l.itemId === ref)?.quantity ?? 0) > MAX_QTY)
      .map(([ref]) => ref);
  };

  /** The event draft a cart line came from. */
  const draftOf = (lineId: string) => s.draftLines[lineId];

  const getCheckoutOrFail = (id: string) =>
    s.checkouts[id] ?? fail("RESOURCE_NOT_FOUND", "Checkout not found");

  function revalidate(cs: CheckoutSession): CheckoutSession {
    const lines = s.cart.lines.filter((l) => cs.selectedLineIds.includes(l.id));
    if (lines.length === 0) {
      return { ...cs, state: "CANCELLED", issues: [] };
    }
    const issues = findIssues(lines, availableFor);
    const groups = orderGroups(lines, draftOf);
    return {
      ...cs,
      state: issues.length ? "REQUIRES_ACTION" : "AWAITING_PAYMENT",
      selectedLineIds: lines.map((l) => l.id),
      groups,
      issues,
      total: cartTotal(lines),
    };
  }

  /* ---------- M3 helpers: journal, bookings, deliveries ---------- */

  let correlationScope: string | null = null;
  /** Appends to the ordered event journal (docs/05 "Transition event shape"). */
  function record(
    actor: Actor,
    aggregateType: AuditEvent["aggregateType"],
    aggregateId: string,
    aggregateVersion: number,
    eventType: string,
    payload: Record<string, unknown> = {}
  ) {
    const orgId = actor.organizationId;
    s.audit.push({
      eventId: newId(),
      sequence: s.audit.length + 1,
      aggregateType,
      aggregateId,
      aggregateVersion,
      eventType,
      actorId: actor.id,
      organizationId: orgId,
      occurredAt: iso(),
      correlationId: correlationScope ?? `corr-${seed}-${s.audit.length + 1}`,
      payload,
    });
  }
  const actorById = (id: string) => ACTORS.find((a) => a.id === id);
  const CUSTOMER = actorById(ACTOR.customerA)!;
  const SYSTEM_ACTOR: Actor = { id: ACTOR.orgAdmin, name: "System", role: "ORG_ADMIN", organizationId: null };

  const providerOf = (id: string) => PROVIDERS.find((p) => p.id === id);
  const bookingsOf = (orderId: string) => Object.values(s.bookings).filter((b) => b.orderId === orderId);
  const deliveryOf = (orderId: string) => Object.values(s.deliveries).find((d) => d.orderId === orderId);

  /** Service lines become bookings: AUTO providers confirm, MANUAL providers must accept (FLOW-004). */
  /** Creates the order's bookings. A service bought for an event starts when the event does (ADR-027). */
  function onOrderCreated(o: Order, eventStartFor: (itemId: string) => string | undefined = () => undefined) {
    record(CUSTOMER, "ORDER", o.id, o.version, "order.created", { providerId: o.providerId });
    const windowStart =
      o.window.kind === "SCHEDULED" && o.window.start
        ? o.window.start
        : new Date(now().getTime() + 2 * 3_600_000).toISOString();
    for (const l of o.lines.filter((x) => x.kind === "SERVICE")) {
      const start = eventStartFor(l.itemId) ?? windowStart;
      const b: Booking = {
        id: newId(),
        orderId: o.id,
        providerId: o.providerId,
        itemId: l.itemId,
        title: l.title,
        hours: l.quantity,
        start,
        end: new Date(Date.parse(start) + l.quantity * 3_600_000).toISOString(),
        state: "REQUESTED",
        version: 1,
        createdAt: iso(),
      };
      const auto =
        providerOf(o.providerId)?.confirmationMode === "AUTO" &&
        !findBookingConflict({ ...b, state: "CONFIRMED" }, Object.values(s.bookings));
      b.state = auto ? "CONFIRMED" : "PENDING_ACCEPTANCE";
      b.version = 2;
      s.bookings[b.id] = Booking.parse(b);
      record(CUSTOMER, "BOOKING", b.id, b.version, auto ? "booking.confirmed" : "booking.pending", {
        orderId: o.id,
      });
      if (auto) moveOrder(o.id, ["ACCEPTED"], "SYSTEM", SYSTEM_ACTOR);
    }
  }

  /** Applies one or more order transitions in sequence, journaling each. */
  function moveOrder(
    id: string,
    path: Order["state"][],
    who: "PROVIDER" | "SYSTEM" | "CUSTOMER",
    actor: Actor
  ) {
    // Steps the order has already passed are skipped, so callers can name the whole path.
    for (const to of remainingPath(s.orders[id]!.state, path)) {
      const o = s.orders[id]!;
      s.orders[id] = transitionOrder(o, to, who, iso());
      record(actor, "ORDER", id, s.orders[id]!.version, `order.${to.toLowerCase()}`);
      // An order that ends unfulfilled has nothing left to substitute.
      if (REFUNDED_ENDINGS.includes(to)) {
        const pending = pendingSubFor(id);
        if (pending) setSub(actor, pending, "EXPIRED", { decidedAt: iso() });
        // Payment is simulated: an order that ends unfulfilled is refunded to the simulated card.
        walletAdd(
          "REFUND",
          s.orders[id]!.total,
          { type: "ORDER", id },
          `wallet.reason.order_${to.toLowerCase()}`
        );
      }
    }
    return s.orders[id]!;
  }

  const setBooking = (a: Actor, b: Booking, to: Booking["state"], extra: Partial<Booking> = {}) => {
    assertBookingTransition(b.state, to);
    const next = Booking.parse({ ...b, ...extra, state: to, version: b.version + 1 });
    s.bookings[b.id] = next;
    record(a, "BOOKING", b.id, next.version, `booking.${to.toLowerCase()}`, { orderId: b.orderId });
    return next;
  };
  /** Keeps the order in step with its bookings once every booking agrees (rule in @bp/domain). */
  const syncOrderWithBookings = (a: Actor, orderId: string) => {
    const o = s.orders[orderId]!;
    const plan = orderPathForBookings(
      o.state,
      bookingsOf(orderId).map((b) => b.state)
    );
    if (!plan) return;
    if (plan.releaseStock) releaseOrderStock(o);
    moveOrder(orderId, plan.path, "PROVIDER", a);
  };
  /** Every stock change bumps that item's inventory version, so stale partner counts are refused. */
  function setStock(itemId: string, onHand: number) {
    s.stock[itemId] = onHand;
    s.inventoryVersion[itemId] = (s.inventoryVersion[itemId] ?? 1) + 1;
  }
  function releaseStock(lines: readonly { itemId: string; quantity: number }[]) {
    for (const l of lines) if (s.stock[l.itemId] != null) setStock(l.itemId, s.stock[l.itemId]! + l.quantity);
  }
  /** Releases an order's stock, except a line reported short: that shelf is empty (ADR-020 §1). */
  function releaseOrderStock(o: Order) {
    const short = pendingSubFor(o.id)?.originalItemId;
    releaseStock(o.lines.filter((l) => l.itemId !== short));
  }

  /** One simulated professional step, with the same conflict rule as the professional portal. */
  function advanceBookingAsSystem(b: Booking) {
    if (b.state === "PENDING_ACCEPTANCE") {
      const clash = findBookingConflict({ ...b, state: "CONFIRMED" }, Object.values(s.bookings));
      if (clash) setBooking(SYSTEM_ACTOR, b, "DECLINED", { declineReason: "Calendar conflict (simulated)" });
      else setBooking(SYSTEM_ACTOR, b, "CONFIRMED");
    } else if (b.state === "CONFIRMED") setBooking(SYSTEM_ACTOR, b, "CHECKED_IN");
    else if (b.state === "CHECKED_IN") setBooking(SYSTEM_ACTOR, b, "IN_PROGRESS");
    else if (b.state === "IN_PROGRESS") setBooking(SYSTEM_ACTOR, b, "COMPLETED");
  }

  /** The open booking of this service on one of the event's orders that can still take more hours. */
  function extendableBooking(orderIds: readonly string[], itemId: string): Booking | undefined {
    return Object.values(s.bookings)
      .filter(
        (b) =>
          orderIds.includes(b.orderId) &&
          b.itemId === itemId &&
          ["PENDING_ACCEPTANCE", "CONFIRMED"].includes(b.state) &&
          ["CREATED", "ACCEPTED"].includes(s.orders[b.orderId]?.state ?? "")
      )
      .sort((x, y) =>
        x.createdAt === y.createdAt ? (x.id < y.id ? -1 : 1) : x.createdAt < y.createdAt ? -1 : 1
      )[0];
  }

  /** Moves or lengthens a booking as the domain plans it (ADR-027 rule 2), journaling the change. */
  function changeBooking(a: Actor, b: Booking, change: { start?: string; hours?: number }) {
    const mode = providerOf(b.providerId)?.confirmationMode ?? "MANUAL";
    const plan = planBookingChange(b, change, mode, Object.values(s.bookings));
    if (!plan || (plan.start === b.start && plan.hours === b.hours)) return;
    if (plan.state !== b.state) assertBookingTransition(b.state, plan.state);
    const next = Booking.parse({ ...b, ...plan, version: b.version + 1 });
    s.bookings[b.id] = next;
    record(a, "BOOKING", b.id, next.version, "booking.rescheduled", {
      orderId: b.orderId,
      start: next.start,
      hours: next.hours,
      reconfirm: next.state === "PENDING_ACCEPTANCE" && b.state === "CONFIRMED",
    });
    syncOrderWithBookings(a, b.orderId);
  }

  /* ---------- M5 helpers: substitutions, events, tickets ---------- */

  const orderTotal = (lines: Order["lines"]) => sum(lines.map((l) => multiply(l.unitPrice, l.quantity)));
  const pendingSubFor = (orderId: string) =>
    Object.values(s.substitutions).find((x) => x.orderId === orderId && x.state === "AWAITING_APPROVAL");

  function setSub(a: Actor, x: Substitution, to: Substitution["state"], extra: Partial<Substitution> = {}) {
    assertSubstitutionTransition(x.state, to);
    const next = Substitution.parse({ ...x, ...extra, state: to, version: x.version + 1 });
    s.substitutions[x.id] = next;
    record(a, "SUBSTITUTION", x.id, next.version, `substitution.${to.toLowerCase()}`, { orderId: x.orderId });
    return next;
  }

  /** Removes a line the customer did not accept; an order left empty is cancelled with a simulated refund. */
  function removeOrderLine(a: Actor, x: Substitution) {
    const o = s.orders[x.orderId]!;
    // Defensive: an order that already ended is never modified (its proposal is retired with it).
    if (CLOSED_ORDER_STATES.includes(o.state)) return;
    const refund = multiply(x.originalUnitPrice, x.quantity);
    const lines = o.lines.filter((l) => l.itemId !== x.originalItemId);
    if (!lines.length) {
      moveOrder(
        o.id,
        o.state === "CANCEL_REQUESTED" ? ["CANCELLED"] : ["CANCEL_REQUESTED", "CANCELLED"],
        "SYSTEM",
        a
      );
    } else {
      s.orders[o.id] = Order.parse({ ...o, lines, total: orderTotal(lines), version: o.version + 1 });
      record(a, "ORDER", o.id, s.orders[o.id]!.version, "order.line_removed", { itemId: x.originalItemId });
      walletAdd("REFUND", refund, { type: "ORDER", id: o.id }, "wallet.reason.item_removed");
    }
    record(a, "ORDER", o.id, s.orders[o.id]!.version, "order.refund_simulated", {
      minorUnits: refund.minorUnits,
      currency: refund.currency,
    });
  }

  /** Proposals past their deadline expire and the item comes off the order (never silently swapped). */
  function expireSubstitutions(a: Actor = SYSTEM_ACTOR) {
    for (const x of Object.values(s.substitutions)) {
      if (x.state === "AWAITING_APPROVAL" && Date.parse(x.expiresAt) <= now().getTime()) {
        setSub(a, x, "EXPIRED", { decidedAt: iso() });
        removeOrderLine(a, x);
      }
    }
  }

  /* ---------- M5.2 helpers: wallet, notifications, timeline, item changes ---------- */

  function walletAdd(
    kind: WalletEntry["kind"],
    amount: WalletEntry["amount"],
    source: WalletEntry["source"],
    reasonKey: string
  ) {
    if (amount.minorUnits <= 0) return;
    // Money that came out of the demo wallet goes back into it.
    const k = kind === "REFUND" && source.type === "ORDER" && s.walletPaid[source.id] ? "CREDIT" : kind;
    s.wallet.push(WalletEntry.parse({ id: newId(), kind: k, amount, source, reasonKey, at: iso() }));
  }

  const walletBalance = () =>
    s.wallet.reduce(
      (n, w) =>
        n + (w.kind === "CREDIT" ? w.amount.minorUnits : w.kind === "DEBIT" ? -w.amount.minorUnits : 0),
      0
    );

  const short = (id: string) => id.slice(-6).toUpperCase();

  /** Journal entries the customer is told about: things other people or the system did to their records. */
  const NOTIFY: Record<string, Notification["aggregateType"]> = {
    "order.accepted": "ORDER",
    "order.rejected": "ORDER",
    "order.fulfilling": "ORDER",
    "order.fulfilled": "ORDER",
    "order.fulfillment_failed": "ORDER",
    "order.cancelled": "ORDER",
    "order.cancel_denied": "ORDER",
    "order.lines_changed": "ORDER",
    "substitution.awaiting_approval": "SUBSTITUTION",
    "substitution.expired": "SUBSTITUTION",
    "event.revision.applied": "EVENT_REVISION",
    "event.revision.rejected": "EVENT_REVISION",
    "event.revision.conflict": "EVENT_REVISION",
    "event.live": "EVENT",
    "event.completed": "EVENT",
    "event.cancelled": "EVENT",
    "event.message_posted": "EVENT",
    "ticket.agent_replied": "TICKET",
    "ticket.resolved": "TICKET",
  };

  function notificationFeed(): NotificationFeed {
    const items: Notification[] = [];
    for (let i = s.audit.length - 1; i >= 0 && items.length < 50; i--) {
      const ev = s.audit[i]!;
      const aggregateType = NOTIFY[ev.eventType];
      if (!aggregateType || ev.actorId === CUSTOMER.id || ev.aggregateType !== aggregateType) continue;
      if (ev.eventType === "event.message_posted" && ev.payload.author !== "TEAM") continue;
      let href = "/";
      const params: Record<string, string> = {};
      if (aggregateType === "ORDER") {
        href = `/orders/${ev.aggregateId}`;
        params.order = short(ev.aggregateId);
      } else if (aggregateType === "SUBSTITUTION") {
        const x = s.substitutions[ev.aggregateId];
        href = `/orders/${x?.orderId ?? ""}`;
        params.item = x?.originalTitle ?? "";
      } else if (aggregateType === "EVENT_REVISION" || aggregateType === "EVENT") {
        const eventId = aggregateType === "EVENT" ? ev.aggregateId : String(ev.payload.eventId ?? "");
        href = `/events/${eventId}`;
        params.title = s.events[eventId]?.details.title ?? "";
      } else {
        href = `/support/${ev.aggregateId}`;
      }
      items.push(
        Notification.parse({
          id: ev.eventId,
          sequence: ev.sequence,
          type: ev.eventType.replace(/\./g, "_"),
          aggregateType,
          aggregateId: ev.aggregateId,
          href,
          params,
          at: ev.occurredAt,
          read: ev.sequence <= s.notifyReadSeq,
        })
      );
    }
    return { unread: items.filter((n) => !n.read).length, items };
  }

  /** True when the provider organization has an order behind the event. */
  const providerOfEvent = (e: EventRecord, orgId: string) =>
    e.orderIds.some((id) => s.orders[id]?.providerId === orgId);

  /** What a provider is told about: new work and customer or team decisions on its own records. */
  const OPS_NOTIFY: Record<string, Notification["aggregateType"]> = {
    "order.created": "ORDER",
    "order.cancel_requested": "ORDER",
    "order.lines_changed": "ORDER",
    "substitution.approved": "SUBSTITUTION",
    "substitution.rejected": "SUBSTITUTION",
    "substitution.expired": "SUBSTITUTION",
    "booking.pending": "BOOKING",
    "booking.confirmed": "BOOKING",
    "event.revision.applied": "EVENT_REVISION",
  };
  /** What platform roles must act on: deliveries without a driver or that failed, new help requests, changes to approve. */
  const PLATFORM_NOTIFY: Record<string, { aggregateType: Notification["aggregateType"]; action: OpsAction }> =
    {
      "delivery.created": { aggregateType: "DELIVERY", action: "delivery.assign" },
      "delivery.offer_declined": { aggregateType: "DELIVERY", action: "delivery.assign" },
      "delivery.delivery_failed": { aggregateType: "DELIVERY", action: "delivery.assign" },
      "ticket.opened": { aggregateType: "TICKET", action: "ticket.work" },
      "ticket.reopened": { aggregateType: "TICKET", action: "ticket.work" },
      "event.revision.proposed": { aggregateType: "EVENT_REVISION", action: "event.approve" },
    };

  function platformFeed(a: Actor): NotificationFeed {
    const actions = new Set(Object.values(PLATFORM_NOTIFY).map((x) => x.action));
    if (![...actions].some((action) => can(a, action)))
      fail("FORBIDDEN_SCOPE", "This role has no notification feed");
    const items: Notification[] = [];
    const read = s.opsReadSeq[a.id] ?? 0;
    for (let i = s.audit.length - 1; i >= 0 && items.length < 50; i--) {
      const ev = s.audit[i]!;
      const rule = PLATFORM_NOTIFY[ev.eventType];
      if (!rule || ev.aggregateType !== rule.aggregateType || ev.actorId === a.id || !can(a, rule.action))
        continue;
      let href = "/";
      const params: Record<string, string> = {};
      if (rule.aggregateType === "DELIVERY") {
        const d = s.deliveries[ev.aggregateId];
        if (!d) continue;
        href = "/dispatch";
        params.order = short(d.orderId);
      } else if (rule.aggregateType === "TICKET") {
        const t = s.tickets[ev.aggregateId];
        if (!t) continue;
        href = "/support";
        params.ticket = short(t.id);
      } else {
        const r = s.revisions[ev.aggregateId];
        if (!r) continue;
        href = "/events";
        params.title = s.events[r.eventId]?.details.title ?? "";
      }
      items.push(
        Notification.parse({
          id: ev.eventId,
          sequence: ev.sequence,
          type: ev.eventType.replace(/\./g, "_"),
          aggregateType: rule.aggregateType,
          aggregateId: ev.aggregateId,
          href,
          params,
          at: ev.occurredAt,
          read: ev.sequence <= read,
        })
      );
    }
    return { unread: items.filter((n) => !n.read).length, items };
  }

  function opsFeed(a: Actor): NotificationFeed {
    if (!a.organizationId) return platformFeed(a);
    const org = a.organizationId;
    const items: Notification[] = [];
    const read = s.opsReadSeq[a.id] ?? 0;
    for (let i = s.audit.length - 1; i >= 0 && items.length < 50; i--) {
      const ev = s.audit[i]!;
      const aggregateType = OPS_NOTIFY[ev.eventType];
      if (!aggregateType || ev.aggregateType !== aggregateType || ev.organizationId === org) continue;
      let href = "/";
      const params: Record<string, string> = {};
      if (aggregateType === "ORDER") {
        if (s.orders[ev.aggregateId]?.providerId !== org) continue;
        // A service order is worked as its booking; the booking notification covers it.
        if (Object.values(s.bookings).some((b) => b.orderId === ev.aggregateId)) continue;
        href = `/orders/${ev.aggregateId}`;
        params.order = short(ev.aggregateId);
      } else if (aggregateType === "SUBSTITUTION") {
        const x = s.substitutions[ev.aggregateId];
        if (x?.providerId !== org) continue;
        href = `/orders/${x.orderId}`;
        params.item = x.originalTitle;
        params.order = short(x.orderId);
      } else if (aggregateType === "BOOKING") {
        const b = s.bookings[ev.aggregateId];
        if (b?.providerId !== org) continue;
        href = `/bookings/${b.id}`;
        params.booking = short(b.id);
      } else {
        const r = s.revisions[ev.aggregateId];
        if (!r?.impact.affectedProviderIds.includes(org)) continue;
        href = `/events#pevent-${r.eventId}`;
        params.title = s.events[r.eventId]?.details.title ?? "";
      }
      items.push(
        Notification.parse({
          id: ev.eventId,
          sequence: ev.sequence,
          type: ev.eventType.replace(/\./g, "_"),
          aggregateType,
          aggregateId: ev.aggregateId,
          href,
          params,
          at: ev.occurredAt,
          read: ev.sequence <= read,
        })
      );
    }
    return { unread: items.filter((n) => !n.read).length, items };
  }

  const TIMELINE = new Set([
    "event.confirmed",
    "event.updated",
    "event.orders_linked",
    "event.preparing",
    "event.live",
    "event.completed",
    "event.cancelled",
    "event.on_hold",
    "event.revision.reviewing",
    "event.revision.applied",
    "event.revision.rejected",
    "event.revision.withdrawn",
    "event.revision.conflict",
    "order.created",
    "order.accepted",
    "order.rejected",
    "order.preparing",
    "order.ready",
    "order.fulfilling",
    "order.fulfilled",
    "order.fulfillment_failed",
    "order.cancelled",
    "order.lines_changed",
    "order.line_substituted",
    "substitution.awaiting_approval",
    "substitution.approved",
    "substitution.rejected",
    "substitution.expired",
  ]);

  function eventTimeline(e: EventRecord): TimelineEntry[] {
    const orders = new Set(e.orderIds);
    const by = (actorId: string): TimelineEntry["by"] => {
      const role = actorById(actorId)?.role;
      if (role === "CUSTOMER") return "ORGANIZER";
      if (role === "PARTNER_STAFF" || role === "PROFESSIONAL" || role === "DRIVER") return "PROVIDER";
      return "TEAM";
    };
    return s.audit
      .filter((ev) => {
        if (!TIMELINE.has(ev.eventType)) return false;
        if (ev.aggregateType === "EVENT") return ev.aggregateId === e.id;
        if (ev.aggregateType === "EVENT_REVISION") return ev.payload.eventId === e.id;
        if (ev.aggregateType === "ORDER") return orders.has(ev.aggregateId);
        if (ev.aggregateType === "SUBSTITUTION") return orders.has(String(ev.payload.orderId));
        return false;
      })
      .map((ev) =>
        TimelineEntry.parse({
          sequence: ev.sequence,
          type: ev.eventType.replace(/\./g, "_"),
          aggregateType: ev.aggregateType,
          aggregateId: ev.aggregateId,
          by: by(ev.actorId),
          at: ev.occurredAt,
        })
      )
      .reverse();
  }

  /**
   * Applies an approved revision's item changes to the partner orders behind the event (ADR-021):
   * increases become a supplementary order per provider; decreases come off orders the provider has
   * not started preparing, with a simulated refund. Anything else refuses the approval as a whole.
   */
  function applyItemChanges(a: Actor, e: EventRecord, next: EventDetails): string[] {
    const qty = (items: EventDetails["items"], id: string) =>
      items.filter((i) => i.referenceId === id).reduce((n, i) => n + i.quantity, 0);
    const ids = [...new Set([...e.details.items, ...next.items].map((i) => i.referenceId))].sort();
    // The oldest order carries the checkout, address and delivery window a supplementary order reuses.
    const template = e.orderIds
      .map((id) => s.orders[id])
      .filter((o): o is Order => !!o)
      .sort((x, y) =>
        x.createdAt === y.createdAt ? (x.id < y.id ? -1 : 1) : x.createdAt < y.createdAt ? -1 : 1
      )[0];
    const extra = new Map<string, Order["lines"]>();
    const extended: { booking: Booking; delta: number }[] = [];
    /** The price the booked line keeps: added hours cost what the first ones did. */
    const linePrice = (b: Booking) =>
      s.orders[b.orderId]!.lines.find((l) => l.itemId === b.itemId)!.unitPrice;
    const orderIds = [...e.orderIds];
    for (const id of ids) {
      const delta = qty(next.items, id) - qty(e.details.items, id);
      if (!delta) continue;
      const c = item(id) ?? fail("VALIDATION_FAILED", "Unknown catalog item", { itemId: id });
      if (delta > 0) {
        // A hidden listing is not for sale, by any route (ADR-022 §1).
        if (!isActive(id))
          fail("AVAILABILITY_CHANGED", `${c.title} is not available right now`, { itemId: id });
        if (c.available !== null && c.available < delta)
          fail("AVAILABILITY_CHANGED", `Only ${c.available} of ${c.title} available`, { itemId: id });
        // Added hours extend the service already booked, so the professional sees one longer job
        // instead of a second booking that clashes with the first (ADR-027 rule 2).
        if (c.kind === "SERVICE") {
          const target = extendableBooking(orderIds, id);
          if (target) {
            extended.push({ booking: target, delta });
            continue;
          }
        }
        const lines = extra.get(c.providerId) ?? [];
        lines.push({ itemId: id, kind: c.kind, title: c.title, quantity: delta, unitPrice: c.price });
        extra.set(c.providerId, lines);
        continue;
      }
      if (c.kind === "SERVICE")
        fail("VALIDATION_FAILED", "Booked services can't be reduced in a revision; ask support", {
          itemId: id,
        });
      let left = -delta;
      // Newest orders first, so a supplementary order is undone before the original is touched.
      const newestFirst = [...orderIds].sort((x, y) => {
        const cx = s.orders[x]?.createdAt ?? "";
        const cy = s.orders[y]?.createdAt ?? "";
        return cx === cy ? (x < y ? 1 : -1) : cx < cy ? 1 : -1;
      });
      for (const oid of newestFirst) {
        const o = s.orders[oid];
        if (!o || !["CREATED", "ACCEPTED"].includes(o.state) || left === 0) continue;
        const line = o.lines.find((l) => l.itemId === id);
        if (!line) continue;
        // A line waiting on the customer's substitution answer keeps its quantity until they answer.
        if (pendingSubFor(o.id)?.originalItemId === id) continue;
        const take = Math.min(left, line.quantity);
        left -= take;
        const st = s.stock[id];
        if (st !== null && st !== undefined) setStock(id, st + take);
        const lines = o.lines
          .map((l) => (l.itemId === id ? { ...l, quantity: l.quantity - take } : l))
          .filter((l) => l.quantity > 0);
        const refund = multiply(line.unitPrice, take);
        if (!lines.length) {
          moveOrder(o.id, ["CANCEL_REQUESTED", "CANCELLED"], "SYSTEM", a);
        } else {
          s.orders[o.id] = Order.parse({ ...o, lines, total: orderTotal(lines), version: o.version + 1 });
          record(a, "ORDER", o.id, s.orders[o.id]!.version, "order.lines_changed", {
            itemId: id,
            quantity: -take,
          });
          walletAdd("REFUND", refund, { type: "ORDER", id: o.id }, "wallet.reason.event_change");
        }
      }
      if (left > 0)
        fail("VALIDATION_FAILED", "Some of these items are already being prepared and can't be reduced", {
          itemId: id,
        });
    }
    if (extra.size && !template) fail("VALIDATION_FAILED", "This event has no order to extend");
    // The event was paid from the wallet, so what it adds is too: the amount charged always equals
    // the order total (ADR-021 §1), and a later refund must return money that was really taken.
    // Each charge is paid the way its order was: a supplementary order like the template, longer
    // hours like the order they extend (later checkouts may have paid differently).
    const paidByWallet = template ? !!s.walletPaid[template.id] : false;
    const owed =
      (paidByWallet
        ? [...extra.values()].flat().reduce((n, l) => n + l.unitPrice.minorUnits * l.quantity, 0)
        : 0) +
      extended
        .filter((x) => s.walletPaid[x.booking.orderId])
        .reduce((n, x) => n + linePrice(x.booking).minorUnits * x.delta, 0);
    if (owed > 0 && walletBalance() < owed)
      fail("PAYMENT_SIMULATED_DECLINE", "Your demo wallet credit doesn't cover this change");
    for (const { booking: b, delta } of extended) {
      const o = s.orders[b.orderId]!;
      const lines = o.lines.map((l) => (l.itemId === b.itemId ? { ...l, quantity: l.quantity + delta } : l));
      s.orders[o.id] = Order.parse({ ...o, lines, total: orderTotal(lines), version: o.version + 1 });
      record(a, "ORDER", o.id, s.orders[o.id]!.version, "order.lines_changed", {
        itemId: b.itemId,
        quantity: delta,
      });
      if (s.walletPaid[o.id])
        walletAdd(
          "DEBIT",
          multiply(linePrice(b), delta),
          { type: "ORDER", id: o.id },
          "wallet.reason.event_change_charge"
        );
      changeBooking(a, s.bookings[b.id]!, { hours: b.hours + delta });
    }
    for (const [providerId, lines] of [...extra].sort(([x], [y]) => (x < y ? -1 : 1))) {
      for (const l of lines) {
        const st = s.stock[l.itemId];
        if (st !== null && st !== undefined) setStock(l.itemId, st - l.quantity);
      }
      const at = iso();
      const o = Order.parse({
        id: newId(),
        checkoutId: template!.checkoutId,
        providerId,
        state: "CREATED",
        version: 1,
        lines,
        total: orderTotal(lines),
        addressId: template!.addressId,
        window: template!.window,
        createdAt: at,
        history: [{ state: "CREATED", at, actor: "SYSTEM" }],
      });
      s.orders[o.id] = o;
      orderIds.push(o.id);
      onOrderCreated(o, () => next.dateTime);
      if (paidByWallet) {
        s.walletPaid[o.id] = true;
        walletAdd("DEBIT", o.total, { type: "ORDER", id: o.id }, "wallet.reason.event_change_charge");
      }
      record(a, "ORDER", o.id, o.version, "order.lines_changed", { eventId: e.id, supplementary: true });
    }
    return orderIds.sort();
  }

  function tracking(o: Order): OrderTracking {
    const d = Object.values(s.deliveries).find((x) => x.orderId === o.id);
    return OrderTracking.parse({
      orderId: o.id,
      deliveryState: d?.state ?? null,
      driverName: d?.driverId ? (actorById(d.driverId)?.name ?? null) : null,
      progress: trackingProgress(d?.state ?? null, o.state),
      updatedAt: d?.updatedAt ?? o.history.at(-1)!.at,
    });
  }

  function postMessage(a: Actor, e: EventRecord, author: EventMessage["author"], body: string) {
    const text = body.trim();
    if (!text) fail("VALIDATION_FAILED", "Write a message first");
    if (text.length > 1000) fail("VALIDATION_FAILED", "Messages are limited to 1000 characters");
    if (e.state === "COMPLETED" || e.state === "CANCELLED")
      fail("INVALID_TRANSITION", `A ${e.state} event's chat is closed`, { allowedActions: [] });
    const m = EventMessage.parse({
      id: newId(),
      eventId: e.id,
      author,
      authorId: a.id,
      body: text,
      at: iso(),
    });
    s.eventMessages[e.id] = [...(s.eventMessages[e.id] ?? []), m];
    // The journal keeps who wrote and when, never the message text (docs/12: no free text in logs).
    record(a, "EVENT", e.id, e.version, "event.message_posted", { author });
    return m;
  }

  const newestFirstAt = (x: { createdAt: string; id: string }, y: { createdAt: string; id: string }) =>
    x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1;

  /** Opens an event workspace for each event draft whose lines were just committed (FLOW-002). */
  function openEventsFor(committedLineIds: readonly string[], orderByLine: ReadonlyMap<string, string>) {
    const drafts = new Map<string, Set<string>>();
    for (const lineId of committedLineIds) {
      const draftId = s.draftLines[lineId];
      if (!draftId) continue;
      if (!drafts.has(draftId)) drafts.set(draftId, new Set());
      const orderId = orderByLine.get(lineId);
      if (orderId) drafts.get(draftId)!.add(orderId);
      delete s.draftLines[lineId];
    }
    for (const [draftId, orderIds] of drafts) {
      const d = s.drafts[draftId];
      const existing = Object.values(s.events).find((e) => e.draftId === draftId);
      if (existing) {
        // A later partial checkout of the same draft: link its orders (details and version unchanged).
        const added = [...orderIds].filter((x) => !existing.orderIds.includes(x));
        if (added.length) {
          s.events[existing.id] = EventRecord.parse({
            ...existing,
            orderIds: [...existing.orderIds, ...added].sort(),
            updatedAt: iso(),
          });
          record(CUSTOMER, "EVENT", existing.id, existing.version, "event.orders_linked", {
            orderIds: added,
          });
        }
        continue;
      }
      if (!d) continue;
      if (!d.dateTime || !d.guestCount || !d.venue || !d.title) continue;
      const details = EventDetails.parse({
        title: d.title,
        dateTime: d.dateTime,
        durationHours: d.durationHours,
        guestCount: d.guestCount,
        venue: d.venue,
        items: d.items,
      });
      const e: EventRecord = EventRecord.parse({
        id: newId(),
        ownerId: CUSTOMER.id,
        draftId,
        orderIds: [...orderIds].sort(),
        state: "CONFIRMED",
        version: 1,
        details,
        quoteTotal: quoteEvent(details.items, item).total,
        tasks: EVENT_TASK_KEYS.map((key) => ({ id: newId(), key, done: false })),
        createdAt: iso(),
        updatedAt: iso(),
      });
      s.events[e.id] = e;
      record(CUSTOMER, "EVENT", e.id, 1, "event.confirmed", { draftId, orderIds: e.orderIds });
    }
  }

  /** The completed or cancelled event that one of these cart lines was drafted for, if any. */
  const closedEventOf = (lineIds: readonly string[]) => {
    const drafts = new Set(lineIds.flatMap((l) => (s.draftLines[l] ? [s.draftLines[l]] : [])));
    return Object.values(s.events).find((e) => drafts.has(e.draftId) && isEventClosed(e.state));
  };

  const ownEvent = (id: string) => {
    const e = s.events[id] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
    if (e.ownerId !== CUSTOMER.id) fail("FORBIDDEN_SCOPE", "Only the organizer can change this event");
    return e;
  };

  function setRevision(
    a: Actor,
    r: EventRevision,
    to: EventRevision["state"],
    extra: Partial<EventRevision> = {}
  ) {
    assertRevisionTransition(r.state, to);
    const next = EventRevision.parse({ ...r, ...extra, state: to });
    s.revisions[r.id] = next;
    record(a, "EVENT_REVISION", r.id, s.events[r.eventId]!.version, `event.revision.${to.toLowerCase()}`, {
      eventId: r.eventId,
    });
    return next;
  }

  /** Validates proposed details and opens a revision in review with its impact analysis. */
  function proposeRevision(
    e: EventRecord,
    baseVersion: number,
    input: EventDetails,
    note: string,
    rebasedFrom?: string
  ) {
    if (!acceptsRevisions(e.state))
      fail("INVALID_TRANSITION", `A ${e.state} event cannot be revised`, { allowedActions: [] });
    assertVersion(e.version, baseVersion);
    const parsed = EventDetails.safeParse(input);
    if (!parsed.success)
      fail("VALIDATION_FAILED", "Invalid event details", {
        issues: parsed.error.issues.map((i) => i.path.join(".")),
      });
    const details = parsed.data!;
    // Only rescheduling must point to the future; a live event keeps its (past) start time.
    if (details.dateTime !== e.details.dateTime && Date.parse(details.dateTime) <= now().getTime())
      fail("VALIDATION_FAILED", "Event time must be in the future");
    if (JSON.stringify(details) === JSON.stringify(e.details)) fail("VALIDATION_FAILED", "Nothing changed");
    const r: EventRevision = EventRevision.parse({
      id: newId(),
      eventId: e.id,
      baseVersion,
      state: "PROPOSED",
      proposedBy: CUSTOMER.id,
      details,
      impact: revisionImpact(e.details, details, item),
      note: note.trim().slice(0, 280),
      ...(rebasedFrom ? { rebasedFrom } : {}),
      createdAt: iso(),
    });
    s.revisions[r.id] = r;
    s.revisionBases[r.id] = structuredClone(e.details);
    record(CUSTOMER, "EVENT_REVISION", r.id, e.version, "event.revision.proposed", { eventId: e.id });
    return setRevision(CUSTOMER, r, "REVIEWING");
  }

  const tmsg = (
    author: TicketMessage["author"],
    authorId: string | null,
    body: string,
    keyed = false,
    params?: Record<string, string>
  ): TicketMessage => ({
    id: newId(),
    author,
    authorId,
    body,
    keyed,
    ...(params ? { params } : {}),
    at: iso(),
  });

  function setTicket(
    a: Actor,
    t: SupportTicket,
    to: SupportTicket["state"] | null,
    extra: Partial<SupportTicket> = {},
    eventType?: string
  ) {
    // Staying in WAITING_CUSTOMER is the one repeat that is legal: an agent may reply twice.
    if (to && !(to === t.state && to === "WAITING_CUSTOMER")) assertTicketTransition(t.state, to);
    const next = SupportTicket.parse({
      ...t,
      ...extra,
      state: to ?? t.state,
      version: t.version + 1,
      updatedAt: iso(),
    });
    s.tickets[t.id] = next;
    record(a, "TICKET", t.id, next.version, eventType ?? `ticket.${(to ?? t.state).toLowerCase()}`);
    return next;
  }

  const cleanMessage = (m: string) => {
    const v = m.trim();
    if (!v) fail("VALIDATION_FAILED", "Write a message first");
    return v.slice(0, 1000);
  };

  const api: CustomerApi = {
    listProviders: () => call(null, () => structuredClone(PROVIDERS)),
    listCatalog: (kinds?: ItemKind[]) =>
      call(CatalogItem.array(), () =>
        CATALOG.filter((c) => (!kinds || kinds.includes(c.kind)) && isActive(c.id)).map((c) => item(c.id)!)
      ),
    getItem: (id) =>
      call(CatalogItem, () =>
        isActive(id)
          ? (item(id) ?? fail("RESOURCE_NOT_FOUND", "Item not found", { id }))
          : fail("RESOURCE_NOT_FOUND", "Item not found", { id })
      ),

    getCart: () => call(Cart, () => s.cart),
    addToCart: (itemId, quantity = 1) =>
      call(Cart, () => {
        const it = item(itemId) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
        // A package has no date or guests of its own: it is bought through an event draft (REQ-EVT-01).
        if (it.kind === "PACKAGE") fail("VALIDATION_FAILED", "Packages are booked through the event planner");
        if (!isActive(itemId))
          fail("AVAILABILITY_CHANGED", "This item is not available right now", { itemId });
        // An event's line belongs to that event: more of it is changed through the event, not added here.
        const line = s.cart.lines.find((l) => l.itemId === itemId);
        if (line && draftOf(line.id))
          fail("VALIDATION_FAILED", "This item is in your cart for an event", { itemId });
        s.cart = addLine(s.cart, it, quantity, newId);
        return s.cart;
      }),
    updateCartLine: (lineId, patch) =>
      call(Cart, () => {
        s.cart = updateLine(s.cart, lineId, patch);
        return s.cart;
      }),
    removeCartLine: (lineId) =>
      call(Cart, () => {
        s.cart = removeLine(s.cart, lineId);
        return s.cart;
      }),

    listAddresses: () => call(Address.array(), () => s.addresses),
    addAddress: (input: NewAddress) =>
      call(Address, () => {
        const parsed = NewAddress.safeParse(input);
        if (!parsed.success)
          fail("VALIDATION_FAILED", "Invalid address", {
            issues: parsed.error.issues.map((i) => i.path.join(".")),
          });
        const a = { ...parsed.data!, id: newId() };
        s.addresses.push(a);
        return a;
      }),

    createCheckout: (req: CreateCheckoutSession, key: string) =>
      call(CheckoutSession, () => {
        if (!key || key.length < 8) fail("VALIDATION_FAILED", "Idempotency-Key is required");
        const fp = JSON.stringify([req.mode, [...req.selectedLineIds].sort()]);
        const prior = s.idem[key];
        if (prior) {
          if (prior.fp !== fp)
            fail("IDEMPOTENCY_CONFLICT", "Idempotency-Key reused with a different request");
          return s.checkouts[prior.id]!;
        }
        if (req.cartId !== s.cart.id) fail("RESOURCE_NOT_FOUND", "Cart not found");
        if (s.faults.includes("STOCK_DROP")) {
          s.faults = s.faults.filter((f) => f !== "STOCK_DROP");
          const victim = s.cart.lines.find(
            (l) => req.selectedLineIds.includes(l.id) && s.stock[l.itemId] !== null
          );
          if (victim) setStock(victim.itemId, Math.max(0, victim.quantity - 1));
        }
        const cs = startCheckout(s.cart, req.selectedLineIds, req.mode, availableFor, newId, draftOf);
        s.checkouts[cs.id] = cs;
        s.idem[key] = { fp, id: cs.id };
        return cs;
      }),
    getCheckout: (id) => call(CheckoutSession, () => getCheckoutOrFail(id)),
    resolveCheckoutIssue: (id, lineId, action) =>
      call(CheckoutSession, () => {
        const cs = getCheckoutOrFail(id);
        if (cs.state !== "REQUIRES_ACTION") fail("INVALID_TRANSITION", "Checkout has no pending issues");
        const issue =
          cs.issues.find((i) => i.lineId === lineId) ?? fail("RESOURCE_NOT_FOUND", "No issue for that line");
        let selected = cs.selectedLineIds;
        if (action === "ACCEPT_AVAILABLE" && issue.available > 0) {
          s.cart = updateLine(s.cart, lineId, { quantity: issue.available });
        } else {
          s.cart = removeLine(s.cart, lineId);
          selected = selected.filter((l) => l !== lineId);
        }
        // Removing the last selected line ends the session. It keeps its original selection
        // (the contract requires at least one id) so the record shows what was abandoned.
        const next: CheckoutSession = selected.length
          ? revalidate({ ...cs, selectedLineIds: selected })
          : { ...cs, state: "CANCELLED", issues: [], groups: [], total: { ...cs.total, minorUnits: 0 } };
        next.retainedLineIds = s.cart.lines
          .filter((l) => !next.selectedLineIds.includes(l.id))
          .map((l) => l.id);
        s.checkouts[id] = next;
        return next;
      }),
    confirmCheckout: (id, req: ConfirmCheckout, key: string) =>
      call(CheckoutSession, () => {
        const parsed = ConfirmCheckout.safeParse(req);
        if (!parsed.success) fail("VALIDATION_FAILED", "Invalid confirmation");
        const idemKey = `confirm:${key}`;
        const prior = s.idem[idemKey];
        if (prior) {
          if (prior.id !== id) fail("IDEMPOTENCY_CONFLICT", "Idempotency-Key reused for another checkout");
          return s.checkouts[id]!; // retry returns the same result, never duplicate orders
        }
        let cs = getCheckoutOrFail(id);
        // Only an open session can be confirmed; revalidation must never reopen a terminal one.
        if (cs.state !== "AWAITING_PAYMENT" && cs.state !== "REQUIRES_ACTION") {
          fail("INVALID_TRANSITION", `Checkout is ${cs.state}`, { allowedActions: [] });
        }
        if (!s.addresses.some((a) => a.id === req.addressId)) fail("VALIDATION_FAILED", "Unknown address");
        if (req.window.kind === "SCHEDULED" && (!req.window.start || new Date(req.window.start) <= now())) {
          fail("VALIDATION_FAILED", "Scheduled time must be in the future");
        }
        const closed = closedEventOf(cs.selectedLineIds);
        if (closed)
          fail("INVALID_TRANSITION", `This event is ${closed.state}; remove its items from the cart`, {
            eventId: closed.id,
            allowedActions: [],
          });
        cs = revalidate(cs);
        if (cs.state !== "AWAITING_PAYMENT") {
          // Availability changed since validation: hand the issues back for explicit customer action.
          s.checkouts[id] = cs;
          return cs;
        }
        assertCheckoutTransition(cs.state, "PROCESSING");
        s.idem[idemKey] = { fp: "", id };
        if (req.paymentMethod === "SIM_CARD_DECLINE") {
          cs = { ...cs, state: "FAILED", failureCode: "PAYMENT_SIMULATED_DECLINE" };
          s.checkouts[id] = cs;
          return cs; // cart untouched; customer can start a new checkout
        }
        // The demo wallet pays only when its balance covers the whole total (no split payments).
        if (req.paymentMethod === "SIM_WALLET" && walletBalance() < cs.total.minorUnits) {
          cs = { ...cs, state: "FAILED", failureCode: "WALLET_INSUFFICIENT" };
          s.checkouts[id] = cs;
          return cs;
        }
        const at = iso();
        const orderIds: string[] = [];
        const orderByLine = new Map<string, string>();
        for (const g of cs.groups) {
          const lines = s.cart.lines.filter((l) => g.lineIds.includes(l.id));
          for (const l of lines) {
            const st = s.stock[l.itemId];
            if (st !== null && st !== undefined) setStock(l.itemId, st - l.quantity); // reservation
          }
          const order: Order = {
            id: newId(),
            checkoutId: cs.id,
            providerId: g.providerId,
            state: "CREATED",
            version: 1,
            lines: lines.map((l) => ({
              itemId: l.itemId,
              kind: l.kind,
              title: item(l.itemId)?.title ?? l.itemId,
              quantity: l.quantity,
              unitPrice: l.priceSnapshot,
            })),
            total: g.subtotal,
            addressId: req.addressId,
            window: req.window,
            createdAt: at,
            history: [{ state: "CREATED", at, actor: "SYSTEM" }],
          };
          s.orders[order.id] = Order.parse(order);
          orderIds.push(order.id);
          for (const l of lines) orderByLine.set(l.id, order.id);
          const eventStart = new Map(
            lines.flatMap((l) => {
              const at = s.drafts[s.draftLines[l.id] ?? ""]?.dateTime;
              return at ? [[l.itemId, at] as const] : [];
            })
          );
          onOrderCreated(s.orders[order.id]!, (itemId) => eventStart.get(itemId));
        }
        s.cart = removeCommitted(s.cart, cs.selectedLineIds);
        if (req.paymentMethod === "SIM_WALLET") {
          for (const oid of orderIds) s.walletPaid[oid] = true;
          walletAdd("DEBIT", cs.total, { type: "CHECKOUT", id: cs.id }, "wallet.reason.paid_order");
        }
        openEventsFor(cs.selectedLineIds, orderByLine);
        cs = {
          ...cs,
          state: cs.mode === "PARTIAL" && s.cart.lines.length > 0 ? "PARTIALLY_COMPLETED" : "COMPLETED",
          committedLineIds: cs.selectedLineIds,
          retainedLineIds: s.cart.lines.map((l) => l.id),
          orderIds,
        };
        s.checkouts[id] = cs;
        return cs;
      }),
    cancelCheckout: (id) =>
      call(CheckoutSession, () => {
        const cs = getCheckoutOrFail(id);
        assertCheckoutTransition(cs.state, "CANCELLED");
        s.checkouts[id] = { ...cs, state: "CANCELLED" };
        return s.checkouts[id]!;
      }),

    listOrders: () =>
      call(Order.array(), () =>
        Object.values(s.orders).sort((a, b) =>
          a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1
        )
      ),
    getOrder: (id) => call(Order, () => s.orders[id] ?? fail("RESOURCE_NOT_FOUND", "Order not found")),
    requestOrderCancel: (id) =>
      call(Order, () => {
        const o = s.orders[id] ?? fail("RESOURCE_NOT_FOUND", "Order not found");
        if (!canRequestCancel(o.state))
          fail("INVALID_TRANSITION", "This order can no longer be cancelled", { state: o.state });
        s.orders[id] = transitionOrder(o, "CANCEL_REQUESTED", "CUSTOMER", iso());
        record(CUSTOMER, "ORDER", id, s.orders[id]!.version, "order.cancel_requested");
        return s.orders[id]!;
      }),

    newEventDraft: (input = {}) =>
      call(EventDraft, () => {
        const tpl = input.packageId ? PACKAGE_TEMPLATES[input.packageId] : undefined;
        if (input.packageId && !tpl) fail("RESOURCE_NOT_FOUND", "Package not found");
        const est = onTheShelf(
          tpl
            ? estimateEventNeeds(tpl.guestCount, tpl.durationHours, ESTIMATOR_REFS, { dj: tpl.dj })
            : { items: [], assumptions: [] }
        );
        const d: EventDraft = {
          id: newId(),
          schemaVersion: 1,
          title: tpl?.title ?? "",
          locale: input.locale ?? "en",
          timeZone: LA,
          durationHours: tpl?.durationHours ?? 4,
          guestCount: tpl?.guestCount,
          venue: tpl?.venue,
          items: est.items,
          assumptions: est.assumptions,
          missingFields: [],
          source: "WIZARD",
        };
        d.missingFields = missingFields(d);
        s.drafts[d.id] = d;
        return d;
      }),
    saveEventDraft: (draft) =>
      call(EventDraft, () => {
        if (!s.drafts[draft.id]) fail("RESOURCE_NOT_FOUND", "Draft not found");
        const d = EventDraft.parse({ ...draft, missingFields: missingFields(draft) });
        s.drafts[d.id] = d;
        return d;
      }),
    getEventDraft: (id) =>
      call(EventDraft, () => s.drafts[id] ?? fail("RESOURCE_NOT_FOUND", "Draft not found")),
    quoteEventDraft: (id) =>
      call<EventQuote>(null, () => {
        const d = s.drafts[id] ?? fail("RESOURCE_NOT_FOUND", "Draft not found");
        const q = quoteEvent(d.items, item);
        if (q.unknown.length)
          fail("VALIDATION_FAILED", "Draft references unknown catalog items", { unknown: q.unknown });
        const overLimit = overCartLimit(d.items);
        return {
          draftId: id,
          lines: q.lines,
          total: q.total,
          missingFields: missingFields(d),
          overLimit,
          confirmable: isConfirmable(d) && overLimit.length === 0,
        };
      }),
    draftEventFromPrompt: (prompt, locale) =>
      call(EventDraft, () => {
        if (!prompt.trim()) fail("VALIDATION_FAILED", "Prompt is empty");
        const p = parseEventPrompt(prompt.slice(0, 500), now());
        const est = onTheShelf(
          p.guestCount
            ? estimateEventNeeds(p.guestCount, 4, ESTIMATOR_REFS, { dj: p.wantsDj })
            : { items: [], assumptions: [] }
        );
        const d: EventDraft = {
          id: newId(),
          schemaVersion: 1,
          title: p.theme ? `${p.theme}${p.venue ? ` · ${p.venue}` : ""}` : "",
          locale,
          dateTime: p.dateTime,
          timeZone: LA,
          durationHours: 4,
          guestCount: p.guestCount,
          venue: p.venue,
          theme: p.theme,
          items: est.items,
          assumptions: [
            ...est.assumptions,
            "estimate.duration4h",
            ...(p.dateTime ? ["estimate.start8pm"] : []),
          ],
          missingFields: [],
          source: "AI",
        };
        d.missingFields = missingFields(d);
        s.drafts[d.id] = d;
        return d;
      }),
    addEventDraftToCart: (id) =>
      call(Cart, () => {
        const d = s.drafts[id] ?? fail("RESOURCE_NOT_FOUND", "Draft not found");
        if (!isConfirmable(d))
          fail("VALIDATION_FAILED", "Complete the event details first", { missingFields: missingFields(d) });
        const overLimit = overCartLimit(d.items);
        // Never silently cap: the cart must hold exactly what the customer saw in the quote.
        if (overLimit.length)
          fail("VALIDATION_FAILED", `Quantity above ${MAX_QTY} per cart line`, { overLimit });
        const inCart = draftCartConflicts(
          s.cart,
          d.items.map((i) => i.referenceId),
          draftOf,
          d.id
        );
        // Merging would blur which event (if any) the line belongs to; check those out or remove them first.
        if (inCart.length)
          fail("VALIDATION_FAILED", "Some of these items are already in your cart", { inCart });
        for (const it of d.items) {
          const c = item(it.referenceId) ?? fail("VALIDATION_FAILED", "Unknown item in draft");
          s.cart = addLine(s.cart, c, it.quantity, newId);
          const line = s.cart.lines.find((l) => l.itemId === it.referenceId);
          if (line) s.draftLines[line.id] = d.id;
        }
        return s.cart;
      }),

    listSubstitutions: () =>
      call(Substitution.array(), () => Object.values(s.substitutions).sort(newestFirstAt)),
    decideSubstitution: (id, approve, v) =>
      call(Substitution, () => {
        const x = s.substitutions[id] ?? fail("RESOURCE_NOT_FOUND", "Substitution not found");
        assertVersion(x.version, v);
        if (x.state === "AWAITING_APPROVAL" && Date.parse(x.expiresAt) <= now().getTime()) {
          expireSubstitutions(CUSTOMER);
          return s.substitutions[id]!;
        }
        if (x.state !== "AWAITING_APPROVAL")
          fail("INVALID_TRANSITION", `This proposal is already ${x.state}`, { allowedActions: [] });
        if (!approve) {
          const next = setSub(CUSTOMER, x, "REJECTED", { decidedAt: iso() });
          removeOrderLine(CUSTOMER, x);
          return next;
        }
        if (!x.proposedItemId)
          fail("VALIDATION_FAILED", "There is no alternative to approve; remove the item");
        // Approval revalidates price and stock, then applies only if both still hold (docs/05).
        const alt = item(x.proposedItemId!) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
        if (!isActive(alt.id))
          fail("AVAILABILITY_CHANGED", "The alternative is no longer offered", { itemId: alt.id });
        if (alt.price.minorUnits !== x.proposedUnitPrice!.minorUnits)
          fail("AVAILABILITY_CHANGED", "The alternative's price changed", { itemId: alt.id });
        if (alt.available !== null && alt.available < x.quantity)
          fail("AVAILABILITY_CHANGED", "The alternative is no longer in stock", { itemId: alt.id });
        const o = s.orders[x.orderId]!;
        // One line per item: if the order already has the replacement, add to that line.
        const existing = o.lines.find((l) => l.itemId === alt.id);
        // A wallet-paid order settles the price difference in the wallet, so the amount charged
        // always equals the order total and a later full refund returns exactly what was paid.
        // Merged units take the existing line's price, so that is the price to settle against.
        const newUnit = existing ? existing.unitPrice.minorUnits : alt.price.minorUnits;
        const diff = (newUnit - x.originalUnitPrice.minorUnits) * x.quantity;
        if (s.walletPaid[o.id] && diff > 0 && walletBalance() < diff)
          fail("PAYMENT_SIMULATED_DECLINE", "Your demo wallet credit doesn't cover the price difference");
        if (alt.available !== null) setStock(alt.id, alt.available - x.quantity);
        const lines = existing
          ? o.lines
              .filter((l) => l.itemId !== x.originalItemId)
              .map((l) => (l.itemId === alt.id ? { ...l, quantity: l.quantity + x.quantity } : l))
          : o.lines.map((l) =>
              l.itemId === x.originalItemId
                ? { ...l, itemId: alt.id, title: alt.title, unitPrice: alt.price }
                : l
            );
        s.orders[o.id] = Order.parse({ ...o, lines, total: orderTotal(lines), version: o.version + 1 });
        record(CUSTOMER, "ORDER", o.id, s.orders[o.id]!.version, "order.line_substituted", {
          from: x.originalItemId,
          to: alt.id,
        });
        if (s.walletPaid[o.id] && diff > 0)
          walletAdd(
            "DEBIT",
            { currency: o.total.currency, minorUnits: diff },
            { type: "ORDER", id: o.id },
            "wallet.reason.substitution_pricier"
          );
        if (diff < 0)
          walletAdd(
            "REFUND",
            { currency: o.total.currency, minorUnits: -diff },
            { type: "ORDER", id: o.id },
            "wallet.reason.substitution_cheaper"
          );
        return setSub(CUSTOMER, x, "APPROVED", { decidedAt: iso() });
      }),

    listEvents: () =>
      call(EventRecord.array(), () =>
        Object.values(s.events)
          .filter((e) => e.ownerId === CUSTOMER.id)
          .sort(newestFirstAt)
      ),
    getEvent: (id) =>
      call(EventRecord, () => {
        const e = s.events[id] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
        if (e.ownerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Event not found");
        return e;
      }),
    listEventRevisions: (eventId) =>
      call(EventRevision.array(), () => {
        const e = s.events[eventId] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
        if (e.ownerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Event not found");
        return Object.values(s.revisions)
          .filter((r) => r.eventId === eventId)
          .sort(newestFirstAt);
      }),
    proposeEventRevision: (eventId, input) =>
      call(EventRevision, () =>
        proposeRevision(ownEvent(eventId), input.baseVersion, input.details, input.note)
      ),
    withdrawEventRevision: (id) =>
      call(EventRevision, () => {
        const r = s.revisions[id] ?? fail("RESOURCE_NOT_FOUND", "Revision not found");
        ownEvent(r.eventId);
        return setRevision(CUSTOMER, r, "WITHDRAWN");
      }),
    rebaseEventRevision: (id) =>
      call(EventRevision, () => {
        const r = s.revisions[id] ?? fail("RESOURCE_NOT_FOUND", "Revision not found");
        const e = ownEvent(r.eventId);
        if (r.state !== "CONFLICT") fail("INVALID_TRANSITION", "Only a conflicted revision can be rebased");
        if (Object.values(s.revisions).some((x) => x.rebasedFrom === id))
          fail("VALIDATION_FAILED", "This revision was already rebased");
        // Field-level three-way merge: keep only what this revision changed from its own base.
        const base = s.revisionBases[id] ?? e.details;
        const merged = { ...e.details };
        for (const k of Object.keys(merged) as (keyof EventDetails)[])
          if (JSON.stringify(r.details[k]) !== JSON.stringify(base[k]))
            (merged as Record<string, unknown>)[k] = structuredClone(r.details[k]);
        return proposeRevision(e, e.version, merged, r.note, id);
      }),
    setEventTask: (eventId, taskId, done) =>
      call(EventRecord, () => {
        const e = ownEvent(eventId);
        if (!e.tasks.some((t) => t.id === taskId)) fail("RESOURCE_NOT_FOUND", "Task not found");
        // Checklist ticks do not change the event version, so they never conflict with revisions.
        const tasks = e.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const rest = { id: t.id, key: t.key };
          return done ? { ...rest, done: true, doneAt: iso() } : { ...rest, done: false };
        });
        s.events[eventId] = EventRecord.parse({ ...e, tasks, updatedAt: iso() });
        record(CUSTOMER, "EVENT", eventId, e.version, done ? "event.task_done" : "event.task_reopened", {
          taskId,
        });
        return s.events[eventId]!;
      }),

    /* ---------- M5.2 ---------- */

    getWallet: () =>
      call(Wallet, () => {
        return {
          balance: { currency: "USD", minorUnits: walletBalance() },
          entries: [...s.wallet].reverse(),
        };
      }),
    listNotifications: () => call(NotificationFeed, () => notificationFeed()),
    markNotificationsRead: (upToSequence) =>
      call(NotificationFeed, () => {
        if (!Number.isInteger(upToSequence) || upToSequence < 0)
          fail("VALIDATION_FAILED", "upToSequence must be a whole number");
        // Read state only moves forward and never past the journal.
        s.notifyReadSeq = Math.max(s.notifyReadSeq, Math.min(upToSequence, s.audit.length));
        return notificationFeed();
      }),
    getEventTimeline: (eventId) =>
      call(TimelineEntry.array(), () => {
        const e = s.events[eventId] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
        if (e.ownerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Event not found");
        return eventTimeline(e);
      }),
    listEventMessages: (eventId) =>
      call(EventMessage.array(), () => {
        const e = s.events[eventId] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
        if (e.ownerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Event not found");
        return s.eventMessages[eventId] ?? [];
      }),
    postEventMessage: (eventId, body) =>
      call(EventMessage, () => postMessage(CUSTOMER, ownEvent(eventId), "ORGANIZER", body)),
    listOrderBookings: (orderId) =>
      call(Booking.array(), () => {
        if (!s.orders[orderId]) fail("RESOURCE_NOT_FOUND", "Order not found");
        return bookingsOf(orderId).sort((x, y) =>
          x.start === y.start ? (x.id < y.id ? -1 : 1) : x.start < y.start ? -1 : 1
        );
      }),
    getOrderTracking: (orderId) =>
      call(OrderTracking, () => tracking(s.orders[orderId] ?? fail("RESOURCE_NOT_FOUND", "Order not found"))),

    listTickets: () =>
      call(SupportTicket.array(), () =>
        Object.values(s.tickets)
          .filter((t) => t.customerId === CUSTOMER.id)
          .sort(newestFirstAt)
      ),
    getTicket: (id) =>
      call(SupportTicket, () => {
        const t = s.tickets[id];
        if (!t || t.customerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Ticket not found");
        return t!;
      }),
    openTicket: (input) =>
      call(SupportTicket, () => {
        const body = cleanMessage(input.message);
        const order = input.orderId
          ? (s.orders[input.orderId] ?? fail("RESOURCE_NOT_FOUND", "Order not found"))
          : null;
        const ai = triageSupportMessage(body);
        const t = SupportTicket.parse({
          id: newId(),
          customerId: CUSTOMER.id,
          orderId: order?.id ?? null,
          category: ai.category,
          state: "OPEN",
          version: 1,
          assigneeId: null,
          ai,
          messages: [tmsg("CUSTOMER", CUSTOMER.id, body)],
          resolution: null,
          createdAt: iso(),
          updatedAt: iso(),
        });
        s.tickets[t.id] = t;
        record(CUSTOMER, "TICKET", t.id, 1, "ticket.opened", { orderId: t.orderId, category: ai.category });
        const reply =
          ai.suggestion === "SHARE_STATUS"
            ? order
              ? tmsg("AI", null, "support.ai.status", true, { state: order.state })
              : tmsg("AI", null, "support.ai.statusNoOrder", true)
            : tmsg("AI", null, "support.ai.handoff", true, { category: ai.category });
        return setTicket(SYSTEM_ACTOR, t, "TRIAGED", { messages: [...t.messages, reply] });
      }),
    replyTicket: (id, message) =>
      call(SupportTicket, () => {
        const t = s.tickets[id];
        if (!t || t.customerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Ticket not found");
        if (["RESOLVED", "CLOSED"].includes(t!.state))
          fail("INVALID_TRANSITION", "Reopen the request to add a message", { allowedActions: ["REOPEN"] });
        const messages = [...t!.messages, tmsg("CUSTOMER", CUSTOMER.id, cleanMessage(message))];
        return setTicket(
          CUSTOMER,
          t!,
          t!.state === "WAITING_CUSTOMER" ? "ASSIGNED" : null,
          { messages },
          "ticket.customer_replied"
        );
      }),
    markTicketSolved: (id) =>
      call(SupportTicket, () => {
        const t = s.tickets[id];
        if (!t || t.customerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Ticket not found");
        return setTicket(CUSTOMER, t!, "RESOLVED", {
          resolution: {
            action: "NO_ACTION",
            amount: null,
            note: "Solved by Panther AI",
            byActorId: CUSTOMER.id,
            at: iso(),
          },
        });
      }),
    closeTicket: (id) =>
      call(SupportTicket, () => {
        const t = s.tickets[id];
        if (!t || t.customerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Ticket not found");
        return setTicket(CUSTOMER, t!, "CLOSED");
      }),
    reopenTicket: (id, message) =>
      call(SupportTicket, () => {
        const t = s.tickets[id];
        if (!t || t.customerId !== CUSTOMER.id) fail("RESOURCE_NOT_FOUND", "Ticket not found");
        const messages = [...t!.messages, tmsg("CUSTOMER", CUSTOMER.id, cleanMessage(message))];
        return setTicket(CUSTOMER, t!, "REOPENED", { messages, assigneeId: null });
      }),

    sim: {
      clock: () => call(null, () => ({ offsetMinutes: s.clockOffsetMinutes, now: iso() })),
      advanceOrders: () =>
        call(Order.array(), () => {
          for (const o of Object.values(s.orders)) {
            if (isTerminal(o.state)) continue;
            // Deliveries are worked in the operations apps (M3), never by this shortcut, and an
            // order waiting on a substitution decision waits for the customer.
            if (deliveryOf(o.id) || pendingSubFor(o.id)) continue;
            const bs = bookingsOf(o.id);
            if (bs.length && o.state !== "CANCEL_REQUESTED") {
              // Until the apps share state (M4), the customer apps' simulator plays the professional.
              for (const b of bs) advanceBookingAsSystem(b);
              syncOrderWithBookings(SYSTEM_ACTOR, o.id);
              continue;
            }
            const next = nextSimulatedState(o.state);
            if (!next) continue;
            // The same path as the real actors, so the journal, refund and stock stay right.
            if (next === "CANCELLED") releaseOrderStock(o);
            moveOrder(
              o.id,
              [next],
              next !== "CANCELLED" && (o.state === "READY" || o.state === "FULFILLING")
                ? "SYSTEM"
                : "PROVIDER",
              SYSTEM_ACTOR
            );
          }
          return Object.values(s.orders);
        }),
      injectFault: async (kind) => {
        s.faults.push(kind);
        persist();
      },
      reset: async () => {
        s = initialState(seed);
        persist();
      },
    },
  };

  /* ---------- Operations API (M3) ---------- */

  function ops(actorId: string): OpsApi {
    const me = (): Actor => actorById(actorId) ?? fail("AUTH_REQUIRED", "Unknown demo actor");
    /** Runs a command for this actor: authorization, journal correlation, contract validation. */
    const newestFirst = (x: { createdAt: string; id: string }, y: { createdAt: string; id: string }) =>
      x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1;
    const cmd = <T>(schema: z.ZodType<T> | null, fn: (a: Actor) => T) =>
      call(schema, () => {
        const a = me();
        correlationScope = cid();
        try {
          return fn(a);
        } finally {
          correlationScope = null;
        }
      });
    const guard = (a: Actor, action: OpsAction, orgId?: string | null) => {
      authorize(a, action, orgId);
    };

    /** moveOrder skips steps already passed, so a repeated command must be refused here (docs/05). */
    const assertNotAlready = (o: Order, to: Order["state"]) => {
      if (o.state === to) fail("INVALID_TRANSITION", `Order is already ${to}`);
    };
    const orderFor = (a: Actor, id: string, action: OpsAction, expected?: number) => {
      const o = s.orders[id] ?? fail("RESOURCE_NOT_FOUND", "Order not found");
      guard(a, action, o.providerId);
      assertVersion(o.version, expected);
      return o;
    };
    const bookingFor = (a: Actor, id: string, action: OpsAction, expected?: number) => {
      const b = s.bookings[id] ?? fail("RESOURCE_NOT_FOUND", "Booking not found");
      guard(a, action, b.providerId);
      assertVersion(b.version, expected);
      return b;
    };
    const deliveryFor = (a: Actor, id: string, action: OpsAction, expected?: number) => {
      const d = s.deliveries[id] ?? fail("RESOURCE_NOT_FOUND", "Delivery not found");
      guard(a, action, d.providerId);
      if (a.role === "DRIVER" && action === "delivery.work" && d.driverId !== a.id) {
        fail("FORBIDDEN_SCOPE", "This delivery is not assigned to you");
      }
      assertVersion(d.version, expected);
      return d;
    };
    /** An order cannot move on while the customer still has to answer a substitution (REQ-SUB-01). */
    const blockOnSubstitution = (a: Actor, orderId: string) => {
      expireSubstitutions(a);
      if (pendingSubFor(orderId))
        fail("SUBSTITUTION_APPROVAL_REQUIRED", "Waiting for the customer to answer a substitution", {
          substitutionId: pendingSubFor(orderId)!.id,
        });
    };
    const ticketFor = (a: Actor, id: string, action: OpsAction, expected?: number) => {
      guard(a, action);
      const t = s.tickets[id] ?? fail("RESOURCE_NOT_FOUND", "Ticket not found");
      assertVersion(t.version, expected);
      return t;
    };
    /** Only the assigned agent works a ticket; an Org Admin may step in. */
    const assignedTo = (a: Actor, t: SupportTicket) => {
      if (t.assigneeId !== a.id && a.role !== "ORG_ADMIN")
        fail("FORBIDDEN_SCOPE", "Assign the ticket to yourself first");
    };
    const pendingOffer = (d: Delivery) => {
      const last = d.assignments[d.assignments.length - 1];
      return last?.status === "OFFERED" ? last : undefined;
    };

    const dropoffOf = (addressId: string) => {
      const ad = s.addresses.find((x) => x.id === addressId) ?? SEED_ADDRESSES[0]!;
      return { line1: ad.line1, city: ad.city, postalCode: ad.postalCode, deliveryNotes: ad.deliveryNotes };
    };
    const setDelivery = (a: Actor, d: Delivery, to: Delivery["state"], extra: Partial<Delivery> = {}) => {
      assertDeliveryTransition(d.state, to);
      const next = Delivery.parse({ ...d, ...extra, state: to, version: d.version + 1, updatedAt: iso() });
      s.deliveries[d.id] = next;
      record(a, "DELIVERY", d.id, next.version, `delivery.${to.toLowerCase()}`, { orderId: d.orderId });
      return next;
    };
    const driverStatus = (driver: Actor): DriverStatus => ({
      actor: driver,
      online: !!s.driversOnline[driver.id],
      activeDeliveryId:
        Object.values(s.deliveries).find(
          (d) => d.driverId === driver.id && !["DELIVERED", "RETURNED", "UNASSIGNED"].includes(d.state)
        )?.id ?? null,
    });
    const visibleToDriver = (a: Actor, d: Delivery) =>
      d.driverId === a.id || pendingOffer(d)?.driverId === a.id;

    const placeOrder = (lines: Array<[string, number]>) => {
      // Uses the same checkout path as the customer apps, as Customer A.
      for (const [itemId, q] of lines) {
        const it = item(itemId) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
        s.cart = addLine(s.cart, it, q, newId);
      }
      const ids = s.cart.lines.filter((l) => lines.some(([i]) => i === l.itemId)).map((l) => l.id);
      const cs = startCheckout(
        s.cart,
        ids,
        ids.length === s.cart.lines.length ? "COMBINED" : "PARTIAL",
        availableFor,
        newId,
        draftOf
      );
      if (cs.state !== "AWAITING_PAYMENT") fail("AVAILABILITY_CHANGED", "Demo order items are not available");
      s.checkouts[cs.id] = cs;
      return cs;
    };

    return {
      me: () => call(Actor, () => me()),

      /* ---------- M5.3 provider portals ---------- */
      listTeam: () =>
        cmd(Actor.array(), (a) =>
          a.organizationId ? ACTORS.filter((x) => x.organizationId === a.organizationId) : [a]
        ),
      listListings: () =>
        cmd(CatalogListing.array(), (a) => {
          guard(a, "catalog.read");
          return CATALOG.filter((c) => !a.organizationId || c.providerId === a.organizationId).map((c) =>
            listing(c.id)
          );
        }),
      updateListing: (itemId, patch, v) =>
        cmd(CatalogListing, (a) => {
          const c = CATALOG.find((x) => x.id === itemId) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
          const before = listing(itemId);
          const next = planListingUpdate(
            a,
            {
              providerId: c.providerId,
              priceMinor: before.price.minorUnits,
              active: before.active,
              version: before.version,
            },
            patch,
            v
          );
          s.listings[itemId] = { priceMinor: next.priceMinor, active: next.active, version: next.version };
          record(a, "CATALOG", itemId, next.version, "catalog.listing_updated", {
            priceBefore: before.price.minorUnits,
            priceAfter: next.priceMinor,
            active: next.active,
            ...(next.moderated ? { moderated: true } : {}),
          });
          return listing(itemId);
        }),
      listDirectory: () =>
        cmd(null, (a) => {
          guard(a, "directory.read");
          return { actors: structuredClone(ACTORS), providers: structuredClone(PROVIDERS) };
        }),
      listNotifications: () => cmd(NotificationFeed, (a) => opsFeed(a)),
      markNotificationsRead: (upTo) =>
        cmd(NotificationFeed, (a) => {
          if (!Number.isInteger(upTo) || upTo < 0) fail("VALIDATION_FAILED", "Invalid sequence");
          s.opsReadSeq[a.id] = Math.max(s.opsReadSeq[a.id] ?? 0, Math.min(upTo, s.audit.length));
          return opsFeed(a);
        }),

      listOrders: () =>
        cmd(Order.array(), (a) => {
          guard(a, "order.read");
          const all = Object.values(s.orders).sort(newestFirst);
          return a.organizationId && a.role !== "DRIVER"
            ? all.filter((o) => o.providerId === a.organizationId)
            : all;
        }),
      acceptOrder: (id, v) =>
        cmd(Order, (a) => {
          assertNotAlready(orderFor(a, id, "order.accept", v), "ACCEPTED");
          return moveOrder(id, ["ACCEPTED"], "PROVIDER", a);
        }),
      rejectOrder: (id, reason, v) =>
        cmd(Order, (a) => {
          const o = orderFor(a, id, "order.accept", v);
          // Only a new order can be rejected; a repeat must not release its stock twice.
          if (o.state !== "CREATED")
            fail("INVALID_TRANSITION", `Order cannot go from ${o.state} to REJECTED`);
          if (!reason.trim()) fail("VALIDATION_FAILED", "A reason is required");
          // Release the stock this order reserved (invariant 3: held inventory is released).
          releaseOrderStock(o);
          moveOrder(id, ["REJECTED"], "PROVIDER", a);
          record(a, "ORDER", id, s.orders[id]!.version, "order.rejection_reason", {
            reason: reason.slice(0, 280),
          });
          return s.orders[id]!;
        }),
      startPreparing: (id, v) =>
        cmd(Order, (a) => {
          assertNotAlready(orderFor(a, id, "order.prepare", v), "PREPARING");
          blockOnSubstitution(a, id);
          return moveOrder(id, ["PREPARING"], "PROVIDER", a);
        }),
      markReady: (id, v) =>
        cmd(Order, (a) => {
          const o = orderFor(a, id, "order.prepare", v);
          assertNotAlready(o, "READY");
          blockOnSubstitution(a, id);
          moveOrder(id, ["READY"], "PROVIDER", a);
          if (needsDelivery(o.lines)) {
            const d: Delivery = {
              id: newId(),
              orderId: id,
              providerId: o.providerId,
              state: "CREATED",
              version: 1,
              driverId: null,
              dropoff: dropoffOf(o.addressId),
              itemCount: o.lines.reduce((n, l) => n + l.quantity, 0),
              assignments: [],
              evidence: [],
              createdAt: iso(),
              updatedAt: iso(),
            };
            s.deliveries[d.id] = d;
            record(a, "DELIVERY", d.id, 1, "delivery.created", { orderId: id });
            setDelivery(a, d, "UNASSIGNED");
          } else {
            moveOrder(id, ["FULFILLING", "FULFILLED"], "PROVIDER", a);
          }
          return s.orders[id]!;
        }),
      decideCancellation: (id, approve, v) =>
        cmd(Order, (a) => {
          // A service order belongs to whoever works its bookings: stores have no say in those.
          const o = orderFor(a, id, bookingsOf(id).length ? "booking.decide" : "order.accept", v);
          if (o.state !== "CANCEL_REQUESTED") fail("INVALID_TRANSITION", "No cancellation is pending");
          if (approve) {
            releaseOrderStock(o);
            for (const b of bookingsOf(id)) {
              if (b.state === "CONFIRMED") setBooking(a, b, "CANCELLED");
              if (b.state === "PENDING_ACCEPTANCE")
                setBooking(a, b, "DECLINED", { declineReason: "Cancelled by the customer" });
            }
            return moveOrder(id, ["CANCELLED"], "PROVIDER", a);
          }
          // Keeping the order means doing the work: a booking still waiting for an answer must be
          // accepted first, or the order would sit in PREPARING with nothing left to fulfill.
          if (bookingsOf(id).some((b) => b.state === "PENDING_ACCEPTANCE"))
            fail("INVALID_TRANSITION", "Accept or decline the booking before keeping the order");
          return moveOrder(id, ["CANCEL_DENIED", "PREPARING"], "PROVIDER", a);
        }),

      listInventory: () =>
        cmd(InventoryPosition.array(), (a) => {
          guard(a, "inventory.read");
          return CATALOG.filter(
            (c) =>
              (c.kind === "PRODUCT" || c.kind === "RENTAL") &&
              s.stock[c.id] != null &&
              (!a.organizationId || c.providerId === a.organizationId)
          ).map((c) => ({
            itemId: c.id,
            providerId: c.providerId,
            title: c.title,
            onHand: s.stock[c.id]!,
            version: s.inventoryVersion[c.id] ?? 1,
          }));
        }),
      adjustInventory: (itemId, onHand, v) =>
        cmd(InventoryPosition, (a) => {
          const c = CATALOG.find((x) => x.id === itemId) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
          guard(a, "inventory.adjust", c.providerId);
          if (s.stock[itemId] == null) fail("VALIDATION_FAILED", "This item has no tracked stock");
          if (!Number.isInteger(onHand) || onHand < 0 || onHand > 9999)
            fail("VALIDATION_FAILED", "Stock must be 0 to 9999");
          const version = s.inventoryVersion[itemId] ?? 1;
          assertVersion(version, v);
          const before = s.stock[itemId];
          setStock(itemId, onHand);
          record(a, "INVENTORY", itemId, version + 1, "inventory.adjusted", { before, after: onHand });
          return { itemId, providerId: c.providerId, title: c.title, onHand, version: version + 1 };
        }),

      listBookings: () =>
        cmd(Booking.array(), (a) => {
          guard(a, "booking.read");
          const all = Object.values(s.bookings).sort((x, y) =>
            x.start < y.start ? -1 : x.start > y.start ? 1 : x.id < y.id ? -1 : 1
          );
          return a.organizationId ? all.filter((b) => b.providerId === a.organizationId) : all;
        }),
      acceptBooking: (id, v) =>
        cmd(Booking, (a) => {
          const b = bookingFor(a, id, "booking.decide", v);
          const clash = findBookingConflict({ ...b, state: "CONFIRMED" }, Object.values(s.bookings));
          if (clash)
            fail("BOOKING_CONFLICT", "Overlaps another confirmed booking", {
              conflictingBookingId: clash.id,
            });
          const next = setBooking(a, b, "CONFIRMED");
          syncOrderWithBookings(a, b.orderId);
          return next;
        }),
      declineBooking: (id, reason, v) =>
        cmd(Booking, (a) => {
          const b = bookingFor(a, id, "booking.decide", v);
          if (!reason.trim()) fail("VALIDATION_FAILED", "A reason is required");
          const next = setBooking(a, b, "DECLINED", { declineReason: reason.slice(0, 280) });
          syncOrderWithBookings(a, b.orderId);
          return next;
        }),
      checkInBooking: (id, v) =>
        cmd(Booking, (a) => {
          const b = bookingFor(a, id, "booking.work", v);
          if (s.orders[b.orderId]?.state === "CANCEL_REQUESTED")
            fail("INVALID_TRANSITION", "The customer asked to cancel. Decide that first");
          const next = setBooking(a, b, "CHECKED_IN");
          syncOrderWithBookings(a, next.orderId);
          return next;
        }),
      startBooking: (id, v) =>
        cmd(Booking, (a) => {
          const next = setBooking(a, bookingFor(a, id, "booking.work", v), "IN_PROGRESS");
          syncOrderWithBookings(a, next.orderId);
          return next;
        }),
      completeBooking: (id, v) =>
        cmd(Booking, (a) => {
          const next = setBooking(a, bookingFor(a, id, "booking.work", v), "COMPLETED");
          syncOrderWithBookings(a, next.orderId);
          return next;
        }),

      listDeliveries: () =>
        cmd(Delivery.array(), (a) => {
          guard(a, "delivery.read");
          const all = Object.values(s.deliveries).sort(newestFirst);
          if (a.role === "DRIVER") return all.filter((d) => visibleToDriver(a, d));
          return a.organizationId ? all.filter((d) => d.providerId === a.organizationId) : all;
        }),
      listDrivers: () =>
        cmd(null, (a) => {
          guard(a, "delivery.assign");
          return ACTORS.filter((x) => x.role === "DRIVER").map(driverStatus);
        }),
      offerDelivery: (id, driverId, v) =>
        cmd(Delivery, (a) => {
          let d = deliveryFor(a, id, "delivery.assign", v);
          const driver = actorById(driverId);
          if (driver?.role !== "DRIVER") fail("VALIDATION_FAILED", "Not a driver");
          if (!s.driversOnline[driverId]) fail("VALIDATION_FAILED", "Driver is offline", { driverId });
          if (d.state !== "UNASSIGNED" && d.state !== "ASSIGNED")
            fail("INVALID_TRANSITION", "Only deliveries not yet picked up can be (re)assigned", {
              allowedActions: [],
            });
          const offer = pendingOffer(d);
          if (offer?.driverId === driverId) fail("VALIDATION_FAILED", "Already offered to this driver");
          // Reassignment never overwrites history: the previous assignment is revoked, a new revision is appended.
          const assignments = d.assignments.map((x) =>
            x.status === "OFFERED" || (x.status === "ACCEPTED" && x.driverId === d.driverId)
              ? { ...x, status: "REVOKED" as const }
              : x
          );
          assignments.push({
            id: newId(),
            driverId,
            revision: d.assignments.length + 1,
            status: "OFFERED",
            at: iso(),
            byActorId: a.id,
          });
          if (d.state === "ASSIGNED") {
            d = setDelivery(a, d, "UNASSIGNED", { driverId: null, assignments });
            record(a, "DELIVERY", id, d.version, "delivery.reassigned", { toDriverId: driverId });
          } else {
            d = Delivery.parse({ ...d, assignments, version: d.version + 1, updatedAt: iso() });
            s.deliveries[id] = d;
            record(a, "DELIVERY", id, d.version, "delivery.offered", { driverId });
          }
          return d;
        }),
      myStatus: () =>
        cmd(null, (a) => {
          guard(a, "driver.availability");
          return driverStatus(a);
        }),
      setAvailability: (online) =>
        cmd(null, (a) => {
          guard(a, "driver.availability");
          s.driversOnline[a.id] = online;
          record(a, "SIMULATION", a.id, 0, online ? "driver.online" : "driver.offline");
          return driverStatus(a);
        }),
      acceptOffer: (id, v) =>
        cmd(Delivery, (a) => {
          guard(a, "delivery.work");
          const d = s.deliveries[id] ?? fail("RESOURCE_NOT_FOUND", "Delivery not found");
          assertVersion(d.version, v);
          const offer = pendingOffer(d);
          if (offer?.driverId !== a.id) fail("FORBIDDEN_SCOPE", "This offer is not yours or was withdrawn");
          const assignments = d.assignments.map((x) =>
            x === offer ? { ...x, status: "ACCEPTED" as const, at: iso() } : x
          );
          return setDelivery(a, d, "ASSIGNED", { driverId: a.id, assignments });
        }),
      declineOffer: (id, v) =>
        cmd(Delivery, (a) => {
          guard(a, "delivery.work");
          const d = s.deliveries[id] ?? fail("RESOURCE_NOT_FOUND", "Delivery not found");
          assertVersion(d.version, v);
          const offer = pendingOffer(d);
          if (offer?.driverId !== a.id) fail("FORBIDDEN_SCOPE", "This offer is not yours or was withdrawn");
          const next = Delivery.parse({
            ...d,
            assignments: d.assignments.map((x) =>
              x === offer ? { ...x, status: "DECLINED" as const, at: iso() } : x
            ),
            version: d.version + 1,
            updatedAt: iso(),
          });
          s.deliveries[id] = next;
          record(a, "DELIVERY", id, next.version, "delivery.offer_declined");
          return next;
        }),
      arriveAtPickup: (id, v) =>
        cmd(Delivery, (a) => setDelivery(a, deliveryFor(a, id, "delivery.work", v), "AT_PICKUP")),
      confirmPickup: (id, note, v) =>
        cmd(Delivery, (a) => {
          const d = deliveryFor(a, id, "delivery.work", v);
          if (!note.trim()) fail("VALIDATION_FAILED", "A pickup check note is required");
          const next = setDelivery(a, d, "PICKED_UP", {
            evidence: [...d.evidence, { kind: "PICKUP", note: note.slice(0, 280), at: iso() }],
          });
          moveOrder(d.orderId, ["FULFILLING"], "SYSTEM", a);
          return next;
        }),
      departPickup: (id, v) =>
        cmd(Delivery, (a) => setDelivery(a, deliveryFor(a, id, "delivery.work", v), "IN_TRANSIT")),
      arriveAtDropoff: (id, v) =>
        cmd(Delivery, (a) => setDelivery(a, deliveryFor(a, id, "delivery.work", v), "AT_DROPOFF")),
      completeDelivery: (id, verification, note, v) =>
        cmd(Delivery, (a) => {
          const d = deliveryFor(a, id, "delivery.work", v);
          const order = s.orders[d.orderId]!;
          // Policy flag: product orders need the (simulated) recipient check; never a real ID capture.
          const required = recipientCheckRequired(order.lines);
          if (required && verification === "NOT_REQUIRED")
            fail("VALIDATION_FAILED", "This delivery needs the recipient check");
          const result = required ? verification : "NOT_REQUIRED";
          const evidence = [
            ...d.evidence,
            { kind: "DROPOFF" as const, note: note.slice(0, 280), verification: result, at: iso() },
          ];
          if (result === "SIM_FAILED") {
            return setDelivery(a, d, "DELIVERY_FAILED", {
              evidence,
              failureReason: "Recipient check failed (simulated)",
            });
          }
          const next = setDelivery(a, d, "DELIVERED", { evidence });
          moveOrder(d.orderId, ["FULFILLED"], "SYSTEM", a);
          return next;
        }),
      reportException: (id, reason, v) =>
        cmd(Delivery, (a) => {
          const d = deliveryFor(a, id, "delivery.work", v);
          if (!reason.trim()) fail("VALIDATION_FAILED", "A reason is required");
          return setDelivery(a, d, "DELIVERY_FAILED", {
            failureReason: reason.slice(0, 280),
            evidence: [...d.evidence, { kind: "EXCEPTION", note: reason.slice(0, 280), at: iso() }],
          });
        }),
      startReturn: (id, v) =>
        cmd(Delivery, (a) => setDelivery(a, deliveryFor(a, id, "delivery.work", v), "RETURNING")),
      confirmReturned: (id, v) =>
        cmd(Delivery, (a) => {
          const d = deliveryFor(a, id, "delivery.work", v);
          const next = setDelivery(a, d, "RETURNED");
          const o = s.orders[d.orderId]!;
          // Returned goods go back on the shelf; the order ends as a failed fulfillment.
          releaseStock(o.lines);
          if (o.state === "FULFILLING") moveOrder(o.id, ["FULFILLMENT_FAILED"], "SYSTEM", a);
          return next;
        }),

      listSubstitutions: () =>
        cmd(Substitution.array(), (a) => {
          guard(a, "order.read");
          const all = Object.values(s.substitutions).sort(newestFirstAt);
          return a.organizationId && a.role !== "DRIVER"
            ? all.filter((x) => x.providerId === a.organizationId)
            : all;
        }),
      reportShortage: (orderId, itemId, reason, v) =>
        cmd(Substitution, (a) => {
          const o = orderFor(a, orderId, "substitution.propose", v);
          if (!SHORTAGE_ORDER_STATES.includes(o.state))
            fail("INVALID_TRANSITION", `A ${o.state} order cannot change its items`, { allowedActions: [] });
          const line =
            o.lines.find((l) => l.itemId === itemId) ??
            fail("RESOURCE_NOT_FOUND", "Item is not on this order");
          if (line.kind !== "PRODUCT" && line.kind !== "RENTAL")
            fail("VALIDATION_FAILED", "Only stocked items can be substituted");
          if (!reason.trim()) fail("VALIDATION_FAILED", "A reason is required");
          if (pendingSubFor(orderId))
            fail("VALIDATION_FAILED", "This order already has a substitution waiting");
          // The shelf is empty: the item's stock drops to zero so nobody else is sold it.
          setStock(itemId, 0);
          const original = item(itemId)!;
          const pick = suggestSubstitute(
            original,
            line.quantity,
            // Hidden listings are not for sale, so they are never offered as a substitute.
            CATALOG.filter((x) => isActive(x.id)).map((x) => item(x.id)!),
            SIMILAR_ITEMS
          );
          const x: Substitution = Substitution.parse({
            id: newId(),
            orderId,
            providerId: o.providerId,
            originalItemId: itemId,
            originalTitle: line.title,
            originalUnitPrice: line.unitPrice,
            quantity: line.quantity,
            proposedItemId: pick.item?.id ?? null,
            proposedTitle: pick.item?.title ?? null,
            proposedUnitPrice: pick.item?.price ?? null,
            rationale: pick.rationale,
            reason: reason.trim().slice(0, 280),
            state: "DETECTED",
            version: 1,
            createdAt: iso(),
            expiresAt: new Date(now().getTime() + SUBSTITUTION_TTL_MINUTES * 60_000).toISOString(),
          });
          s.substitutions[x.id] = x;
          record(a, "SUBSTITUTION", x.id, 1, "substitution.detected", { orderId, itemId });
          return setSub(SYSTEM_ACTOR, setSub(SYSTEM_ACTOR, x, "PROPOSED"), "AWAITING_APPROVAL");
        }),

      listEvents: () =>
        cmd(EventRecord.array(), (a) => {
          guard(a, "event.read");
          return Object.values(s.events)
            .filter((e) => !a.organizationId || providerOfEvent(e, a.organizationId))
            .sort(newestFirstAt);
        }),
      listEventRevisions: () =>
        cmd(EventRevision.array(), (a) => {
          guard(a, "event.read");
          return Object.values(s.revisions)
            .filter(
              (r) =>
                !a.organizationId ||
                (s.events[r.eventId] && providerOfEvent(s.events[r.eventId]!, a.organizationId))
            )
            .sort(newestFirstAt);
        }),
      decideEventRevision: (id, approve, note) =>
        cmd(EventRevision, (a) => {
          guard(a, "event.approve");
          const r = s.revisions[id] ?? fail("RESOURCE_NOT_FOUND", "Revision not found");
          const e = s.events[r.eventId]!;
          if (r.state !== "REVIEWING")
            fail("INVALID_TRANSITION", `Revision is ${r.state}`, { allowedActions: [] });
          const decisionNote = note.trim().slice(0, 280);
          const decided = { decidedBy: a.id, decidedAt: iso(), ...(decisionNote ? { decisionNote } : {}) };
          if (!approve) {
            if (!decisionNote) fail("VALIDATION_FAILED", "A reason is required");
            return setRevision(a, r, "REJECTED", decided);
          }
          if (!acceptsRevisions(e.state))
            fail("INVALID_TRANSITION", `A ${e.state} event cannot be revised`, { allowedActions: [] });
          // Invariant 4: a revision applies only on the version it was proposed against.
          if (r.baseVersion !== e.version)
            return setRevision(a, r, "CONFLICT", { ...decided, decisionNote: decisionNote || undefined });
          setRevision(a, r, "APPROVED", decided);
          const version = e.version + 1;
          const orderIds = applyItemChanges(a, e, r.details);
          // A new date or time reaches every booking of the event (ADR-027 rule 2).
          if (r.details.dateTime !== e.details.dateTime)
            for (const b of Object.values(s.bookings).filter((x) => orderIds.includes(x.orderId)))
              changeBooking(a, b, { start: r.details.dateTime });
          s.events[e.id] = EventRecord.parse({
            ...s.events[e.id]!,
            orderIds,
            details: structuredClone(r.details),
            version,
            quoteTotal: quoteEvent(r.details.items, item).total,
            updatedAt: iso(),
          });
          record(a, "EVENT", e.id, version, "event.updated", { revisionId: r.id });
          if (r.impact.affectedProviderIds.length)
            record(a, "EVENT", e.id, version, "event.providers_notified", {
              providerIds: r.impact.affectedProviderIds,
            });
          return setRevision(a, s.revisions[id]!, "APPLIED", { appliedVersion: version });
        }),
      listEventMessages: (eventId) =>
        cmd(EventMessage.array(), (a) => {
          guard(a, "event.read");
          // The organizer's chat is with the events team; providers see the event, not the conversation.
          if (a.organizationId) fail("FORBIDDEN_SCOPE", "Providers cannot read the organizer's chat");
          if (!s.events[eventId]) fail("RESOURCE_NOT_FOUND", "Event not found");
          return s.eventMessages[eventId] ?? [];
        }),
      postEventMessage: (eventId, body) =>
        cmd(EventMessage, (a) => {
          guard(a, "event.operate");
          return postMessage(
            a,
            s.events[eventId] ?? fail("RESOURCE_NOT_FOUND", "Event not found"),
            "TEAM",
            body
          );
        }),
      advanceEvent: (id, to) =>
        cmd(EventRecord, (a) => {
          guard(a, "event.operate");
          const e = s.events[id] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
          // Cancelling has consequences for every order of the event; it has its own command.
          if (to === "CANCELLED") fail("VALIDATION_FAILED", "Use cancelEvent to cancel an event");
          assertEventTransition(e.state, to);
          s.events[id] = EventRecord.parse({ ...e, state: to, updatedAt: iso() });
          record(a, "EVENT", id, e.version, `event.${to.toLowerCase()}`);
          // Revisions still in review on a finished event can no longer apply.
          if (to === "COMPLETED" || to === "CANCELLED")
            for (const r of Object.values(s.revisions))
              if (r.eventId === id && r.state === "REVIEWING") setRevision(a, r, "WITHDRAWN");
          return s.events[id]!;
        }),

      cancelEvent: (id, reason) =>
        cmd(EventRecord, (a) => {
          guard(a, "event.operate");
          const e = s.events[id] ?? fail("RESOURCE_NOT_FOUND", "Event not found");
          const why = reason.trim().slice(0, 280);
          if (!why) fail("VALIDATION_FAILED", "A reason is required");
          assertEventTransition(e.state, "CANCELLED");
          const orders = e.orderIds.map((x) => s.orders[x]).filter((o): o is Order => !!o);
          const plan = planEventCancellation({
            orders,
            bookings: orders.flatMap((o) => bookingsOf(o.id)),
            deliveries: Object.values(s.deliveries),
          });
          // ADR-027 rule 1: every order still open is cancelled and refunded, with its bookings.
          for (const oid of plan.cancel) {
            for (const b of bookingsOf(oid))
              if (["REQUESTED", "PENDING_ACCEPTANCE", "CONFIRMED"].includes(b.state))
                setBooking(a, b, "CANCELLED");
            releaseOrderStock(s.orders[oid]!);
            moveOrder(oid, ["CANCEL_REQUESTED", "CANCELLED"], "SYSTEM", a);
          }
          s.events[id] = EventRecord.parse({ ...e, state: "CANCELLED", updatedAt: iso() });
          record(a, "EVENT", id, e.version, "event.cancelled", { reason: why, orderIds: plan.cancel });
          for (const r of Object.values(s.revisions))
            if (r.eventId === id && r.state === "REVIEWING") setRevision(a, r, "WITHDRAWN");
          return s.events[id]!;
        }),

      listTickets: () =>
        cmd(SupportTicket.array(), (a) => {
          guard(a, "ticket.read");
          return Object.values(s.tickets).sort(newestFirstAt);
        }),
      getTicket: (id) => cmd(SupportTicket, (a) => ticketFor(a, id, "ticket.read")),
      assignTicket: (id, v) =>
        cmd(SupportTicket, (a) => {
          const t = ticketFor(a, id, "ticket.work", v);
          if (t.assigneeId === a.id) fail("VALIDATION_FAILED", "Already assigned to you");
          const to = t.state === "TRIAGED" || t.state === "REOPENED" ? "ASSIGNED" : null;
          if (!to && !["ASSIGNED", "WAITING_CUSTOMER", "WAITING_PROVIDER"].includes(t.state))
            fail("INVALID_TRANSITION", `A ${t.state} ticket cannot be assigned`, { allowedActions: [] });
          return setTicket(a, t, to, { assigneeId: a.id }, "ticket.assigned");
        }),
      replyTicket: (id, message, waitForCustomer, v) =>
        cmd(SupportTicket, (a) => {
          const t = ticketFor(a, id, "ticket.work", v);
          assignedTo(a, t);
          if (!["ASSIGNED", "WAITING_CUSTOMER", "WAITING_PROVIDER"].includes(t.state))
            fail("INVALID_TRANSITION", `A ${t.state} ticket cannot take replies`, { allowedActions: [] });
          const messages = [...t.messages, tmsg("AGENT", a.id, cleanMessage(message))];
          return setTicket(
            a,
            t,
            waitForCustomer ? "WAITING_CUSTOMER" : t.state === "ASSIGNED" ? null : "ASSIGNED",
            { messages },
            "ticket.agent_replied"
          );
        }),
      resolveTicket: (id, res, v) =>
        cmd(SupportTicket, (a) => {
          const t = ticketFor(a, id, "ticket.resolve", v);
          assignedTo(a, t);
          const note = res.note.trim();
          if (!note) fail("VALIDATION_FAILED", "A resolution note is required");
          let amount: { currency: string; minorUnits: number } | null = null;
          if (res.action !== "NO_ACTION") {
            const o = t.orderId ? s.orders[t.orderId] : undefined;
            if (!o) fail("VALIDATION_FAILED", "This action needs a linked order");
            if (res.action === "CREDIT") {
              // The limit is per order, not per ticket: credits already given and a refund count.
              const credited = s.wallet
                .filter(
                  (w) =>
                    w.kind === "CREDIT" &&
                    w.source.type === "TICKET" &&
                    s.tickets[w.source.id]?.orderId === o!.id
                )
                .reduce((n, w) => n + w.amount.minorUnits, 0);
              const refunded = ["REJECTED", "CANCELLED", "FULFILLMENT_FAILED"].includes(o!.state)
                ? o!.total.minorUnits
                : 0;
              assertCreditWithinOrder(
                res.amountMinor ?? 0,
                Math.max(0, o!.total.minorUnits - credited - refunded)
              );
              amount = { currency: o!.total.currency, minorUnits: res.amountMinor! };
            }
          }
          const next = setTicket(a, t, "RESOLVED", {
            resolution: { action: res.action, amount, note: note.slice(0, 280), byActorId: a.id, at: iso() },
            messages: [
              ...t.messages,
              tmsg(
                "SYSTEM",
                null,
                `support.resolved.${res.action}`,
                true,
                amount ? { minorUnits: String(amount.minorUnits) } : undefined
              ),
            ],
          });
          if (amount) {
            record(a, "TICKET", id, next.version, "ticket.credit_simulated", {
              orderId: t.orderId,
              minorUnits: amount.minorUnits,
              currency: amount.currency,
            });
            walletAdd("CREDIT", amount, { type: "TICKET", id }, "wallet.reason.support_credit");
          }
          return next;
        }),

      listAudit: (limit = 100) =>
        cmd(AuditEvent.array(), (a) => {
          guard(a, "audit.read");
          return [...s.audit].reverse().slice(0, limit);
        }),

      sim: {
        clock: () => call(null, () => ({ offsetMinutes: s.clockOffsetMinutes, now: iso() })),
        advanceClock: (minutes) =>
          cmd(null, (a) => {
            guard(a, "sim.control");
            if (!Number.isInteger(minutes) || minutes < 1 || minutes > 7 * 24 * 60)
              fail("VALIDATION_FAILED", "1 minute to 7 days");
            s.clockOffsetMinutes += minutes;
            record(a, "SIMULATION", "clock", 0, "sim.clock_advanced", { minutes });
            for (const b of Object.values(s.bookings)) {
              if (b.state === "PENDING_ACCEPTANCE" && Date.parse(b.start) <= now().getTime()) {
                setBooking(SYSTEM_ACTOR, b, "EXPIRED");
                syncOrderWithBookings(SYSTEM_ACTOR, b.orderId);
              }
            }
            expireSubstitutions();
            return { offsetMinutes: s.clockOffsetMinutes, now: iso() };
          }),
        placeDemoOrder: (kind) =>
          cmd(CheckoutSession, (a) => {
            guard(a, "sim.control");
            const lines: Array<[string, number]> =
              kind === "DELIVERY"
                ? [
                    [ITEM.sparkling, 2],
                    [ITEM.ice, 1],
                  ]
                : [[ITEM.bartender, 4]];
            const cs = placeOrder(lines);
            record(a, "SIMULATION", cs.id, 0, "sim.demo_order", { kind });
            return cs;
          }).then((cs) =>
            api
              .confirmCheckout(
                cs.id,
                {
                  addressId: SEED_ADDRESSES[0]!.id,
                  window: { kind: "ASAP", timeZone: LA },
                  paymentMethod: "SIM_CARD_OK",
                },
                `demo-${cs.id}`
              )
              .then((done) => Promise.all(done.orderIds.map((oid) => api.getOrder(oid))))
          ),
        injectFault: async (kind) => {
          if (!can(me(), "sim.control"))
            throw new ApiError("FORBIDDEN_SCOPE", "Simulation control only", cid());
          return api.sim.injectFault(kind);
        },
        reset: async () => {
          if (!can(me(), "sim.control"))
            throw new ApiError("FORBIDDEN_SCOPE", "Simulation control only", cid());
          return api.sim.reset();
        },
      },
    };
  }

  return Object.assign(api, { ops, exportState: () => JSON.stringify(s) });
}
