import {
  Address,
  Cart,
  CatalogItem,
  CheckoutSession,
  ConfirmCheckout,
  CreateCheckoutSession,
  EventDraft,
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
} from "@bp/domain";
import type { z } from "zod";
import { CATALOG, ESTIMATOR_REFS, PACKAGE_TEMPLATES, PROVIDERS, SEED_ADDRESSES } from "./seed";
import { ApiError, type CustomerApi, type EventQuote, type FaultKind } from "./types";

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
  v: 2;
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
}

function uuidFrom(seed: number, n: number): string {
  const hex = (seed * 1_000_003 + n).toString(16).padStart(12, "0").slice(-12);
  return `e0000000-0000-4000-8000-${hex}`;
}

function initialState(seed: number): State {
  return {
    v: 2,
    counter: 0,
    stock: Object.fromEntries(CATALOG.map((c) => [c.id, c.available])),
    cart: { id: uuidFrom(seed, 0), version: 0, lines: [] },
    addresses: structuredClone(SEED_ADDRESSES),
    checkouts: {},
    idem: {},
    orders: {},
    drafts: {},
    faults: [],
  };
}

/**
 * In-process, deterministic implementation of CustomerApi. All mutations go through domain
 * functions; all responses are validated against @bp/contracts schemas before returning.
 * State can be persisted for demo continuity but is not a system of record (ADR-012/015).
 */
export function createMockApi(opts: MockApiOptions = {}): CustomerApi {
  const seed = opts.seed ?? 1;
  const latency = opts.latencyMs ?? 0;
  const now = opts.now ?? (() => new Date());
  let s: State = load() ?? initialState(seed);
  let correlation = 0;

  function load(): State | null {
    try {
      const raw = opts.storage?.load();
      if (!raw) return null;
      const parsed = JSON.parse(raw) as State;
      return parsed?.v === 2 ? parsed : null;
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
          if (victim) s.stock[victim.itemId] = Math.max(0, victim.quantity - 1);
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
            if (st !== null && st !== undefined) s.stock[l.itemId] = st - l.quantity; // reservation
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
  return api;
}
