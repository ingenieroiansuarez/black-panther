import {
  Actor,
  Address,
  AuditEvent,
  Booking,
  Cart,
  CatalogItem,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  EventDraft,
  Delivery,
  InventoryPosition,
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
  groupByProvider,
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
  assertVersion,
  authorize,
  findBookingConflict,
  can,
  type OpsAction,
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
  v: 4;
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
}

function uuidFrom(seed: number, n: number): string {
  const hex = (seed * 1_000_003 + n).toString(16).padStart(12, "0").slice(-12);
  return `e0000000-0000-4000-8000-${hex}`;
}

function initialState(seed: number): State {
  return {
    v: 4,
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
      const parsed = JSON.parse(raw) as State;
      return parsed?.v === 4 ? parsed : null;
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
    return c ? { ...c, available: s.stock[c.id] ?? null } : undefined;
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

  const getCheckoutOrFail = (id: string) =>
    s.checkouts[id] ?? fail("RESOURCE_NOT_FOUND", "Checkout not found");

  function revalidate(cs: CheckoutSession): CheckoutSession {
    const lines = s.cart.lines.filter((l) => cs.selectedLineIds.includes(l.id));
    if (lines.length === 0) {
      return { ...cs, state: "CANCELLED", issues: [] };
    }
    const issues = findIssues(lines, (id) => s.stock[id] ?? null);
    const groups = [...groupByProvider(lines).entries()].map(([providerId, ls]) => ({
      providerId,
      lineIds: ls.map((l) => l.id),
      subtotal: cartTotal(ls),
    }));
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
  const needsDelivery = (o: Order) => o.lines.some((l) => l.kind === "PRODUCT" || l.kind === "RENTAL");
  const bookingsOf = (orderId: string) => Object.values(s.bookings).filter((b) => b.orderId === orderId);
  const deliveryOf = (orderId: string) => Object.values(s.deliveries).find((d) => d.orderId === orderId);

  /** Service lines become bookings: AUTO providers confirm, MANUAL providers must accept (FLOW-004). */
  function onOrderCreated(o: Order) {
    record(CUSTOMER, "ORDER", o.id, o.version, "order.created", { providerId: o.providerId });
    const start =
      o.window.kind === "SCHEDULED" && o.window.start
        ? o.window.start
        : new Date(now().getTime() + 2 * 3_600_000).toISOString();
    for (const l of o.lines.filter((x) => x.kind === "SERVICE")) {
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
    const at = path.indexOf(s.orders[id]!.state);
    for (const to of at >= 0 ? path.slice(at + 1) : path) {
      const o = s.orders[id]!;
      s.orders[id] = transitionOrder(o, to, who, iso());
      record(actor, "ORDER", id, s.orders[id]!.version, `order.${to.toLowerCase()}`);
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
  /** Keeps the order in step with its bookings once every booking agrees. */
  const syncOrderWithBookings = (a: Actor, orderId: string) => {
    const bs = bookingsOf(orderId);
    const all = (...st: Booking["state"][]) => bs.every((b) => st.includes(b.state));
    const o = s.orders[orderId]!;
    if (isTerminal(o.state)) return;
    if (all("DECLINED", "EXPIRED") && o.state === "CREATED") moveOrder(orderId, ["REJECTED"], "PROVIDER", a);
    else if (all("COMPLETED"))
      moveOrder(orderId, ["ACCEPTED", "PREPARING", "READY", "FULFILLING", "FULFILLED"], "PROVIDER", a);
    else if (all("CHECKED_IN", "IN_PROGRESS", "COMPLETED"))
      moveOrder(orderId, ["ACCEPTED", "PREPARING", "READY", "FULFILLING"], "PROVIDER", a);
    else if (all("CONFIRMED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED") && o.state === "CREATED")
      moveOrder(orderId, ["ACCEPTED"], "PROVIDER", a);
  };
  /** Every stock change bumps that item's inventory version, so stale partner counts are refused. */
  function setStock(itemId: string, onHand: number) {
    s.stock[itemId] = onHand;
    s.inventoryVersion[itemId] = (s.inventoryVersion[itemId] ?? 1) + 1;
  }
  function releaseStock(lines: readonly { itemId: string; quantity: number }[]) {
    for (const l of lines) if (s.stock[l.itemId] != null) setStock(l.itemId, s.stock[l.itemId]! + l.quantity);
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

  const api: CustomerApi = {
    listProviders: () => call(null, () => structuredClone(PROVIDERS)),
    listCatalog: (kinds?: ItemKind[]) =>
      call(CatalogItem.array(), () =>
        CATALOG.filter((c) => !kinds || kinds.includes(c.kind)).map((c) => item(c.id)!)
      ),
    getItem: (id) =>
      call(CatalogItem, () => item(id) ?? fail("RESOURCE_NOT_FOUND", "Item not found", { id })),

    getCart: () => call(Cart, () => s.cart),
    addToCart: (itemId, quantity = 1) =>
      call(Cart, () => {
        const it = item(itemId) ?? fail("RESOURCE_NOT_FOUND", "Item not found");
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
        const cs = startCheckout(s.cart, req.selectedLineIds, req.mode, (id) => s.stock[id] ?? null, newId);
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
        const at = iso();
        const orderIds: string[] = [];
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
          onOrderCreated(s.orders[order.id]!);
        }
        s.cart = removeCommitted(s.cart, cs.selectedLineIds);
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
        const est = tpl
          ? estimateEventNeeds(tpl.guestCount, tpl.durationHours, ESTIMATOR_REFS, { dj: tpl.dj })
          : { items: [], assumptions: [] };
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
        const est = p.guestCount
          ? estimateEventNeeds(p.guestCount, 4, ESTIMATOR_REFS, { dj: p.wantsDj })
          : { items: [], assumptions: [] };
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
        for (const it of d.items) {
          const c = item(it.referenceId) ?? fail("VALIDATION_FAILED", "Unknown item in draft");
          s.cart = addLine(s.cart, c, it.quantity, newId);
        }
        return s.cart;
      }),

    sim: {
      advanceOrders: () =>
        call(Order.array(), () => {
          const at = iso();
          for (const o of Object.values(s.orders)) {
            if (isTerminal(o.state)) continue;
            // Deliveries are worked in the operations apps (M3), never by this shortcut.
            if (deliveryOf(o.id)) continue;
            const bs = bookingsOf(o.id);
            if (bs.length && o.state !== "CANCEL_REQUESTED") {
              // Until the apps share state (M4), the customer apps' simulator plays the professional.
              for (const b of bs) advanceBookingAsSystem(b);
              syncOrderWithBookings(SYSTEM_ACTOR, o.id);
              continue;
            }
            const next = nextSimulatedState(o.state);
            if (next)
              s.orders[o.id] = transitionOrder(
                o,
                next,
                next === "CANCELLED"
                  ? "PROVIDER"
                  : o.state === "READY" || o.state === "FULFILLING"
                    ? "SYSTEM"
                    : "PROVIDER",
                at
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
        (id) => s.stock[id] ?? null,
        newId
      );
      if (cs.state !== "AWAITING_PAYMENT") fail("AVAILABILITY_CHANGED", "Demo order items are not available");
      s.checkouts[cs.id] = cs;
      return cs;
    };

    return {
      me: () => call(Actor, () => me()),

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
          orderFor(a, id, "order.accept", v);
          return moveOrder(id, ["ACCEPTED"], "PROVIDER", a);
        }),
      rejectOrder: (id, reason, v) =>
        cmd(Order, (a) => {
          const o = orderFor(a, id, "order.accept", v);
          // Only a new order can be rejected; a repeat must not release its stock twice.
          if (o.state !== "CREATED")
            fail("INVALID_TRANSITION", `Order cannot go from ${o.state} to REJECTED`);
          if (!reason.trim()) fail("VALIDATION_FAILED", "A reason is required");
          moveOrder(id, ["REJECTED"], "PROVIDER", a);
          // Release the stock this order reserved (invariant 3: held inventory is released).
          releaseStock(o.lines);
          record(a, "ORDER", id, s.orders[id]!.version, "order.rejection_reason", {
            reason: reason.slice(0, 280),
          });
          return s.orders[id]!;
        }),
      startPreparing: (id, v) =>
        cmd(Order, (a) => {
          orderFor(a, id, "order.prepare", v);
          return moveOrder(id, ["PREPARING"], "PROVIDER", a);
        }),
      markReady: (id, v) =>
        cmd(Order, (a) => {
          const o = orderFor(a, id, "order.prepare", v);
          moveOrder(id, ["READY"], "PROVIDER", a);
          if (needsDelivery(o)) {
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
          const o = orderFor(a, id, "order.accept", v);
          if (o.state !== "CANCEL_REQUESTED") fail("INVALID_TRANSITION", "No cancellation is pending");
          if (approve) {
            releaseStock(o.lines);
            for (const b of bookingsOf(id)) if (b.state === "CONFIRMED") setBooking(a, b, "CANCELLED");
            return moveOrder(id, ["CANCELLED"], "PROVIDER", a);
          }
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
          const next = setBooking(a, bookingFor(a, id, "booking.work", v), "CHECKED_IN");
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
          const required = order.lines.some((l) => l.kind === "PRODUCT");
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
