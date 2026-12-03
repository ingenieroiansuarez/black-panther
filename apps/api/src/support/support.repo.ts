import { randomUUID } from "node:crypto";
import { type Actor, type ResolutionAction, SupportTicket, type TicketMessage } from "@bp/contracts";
import {
  assertCreditWithinOrder,
  assertTicketTransition,
  assertVersion,
  authorize,
  type OpsAction,
  triageSupportMessage,
} from "@bp/domain";
import { ORDER_SQL, type OrderRow } from "../commerce/commerce.repo";
import { post, walletAccount } from "../commerce/ledger";
import type { Database, Queryable } from "../db/database";
import { ApiError } from "../http/errors";
import { audit } from "../platform/audit";
import { appendEvent } from "../platform/outbox";
import { clock } from "../platform/clock";

/*
 * Support tickets (docs/05 "Support", FLOW-007). The customer opens a request; Panther AI's rule-based
 * stand-in triages it and can share an order's status itself, but anything that moves money or goods
 * needs a person. Support assigns, replies and resolves; a simulated credit is capped per order at what
 * is left of its total after earlier credits and a refund (docs/12). Same rules as the simulator.
 *
 * Lock order: the ticket, then (for a credit) its order. Message text never reaches the outbox or audit.
 */

const iso = () => clock.iso();

interface TicketRow {
  id: string;
  customer_id: string;
  order_id: string | null;
  category: SupportTicket["category"];
  state: SupportTicket["state"];
  version: number;
  assignee_id: string | null;
  ai: SupportTicket["ai"];
  resolution: SupportTicket["resolution"];
  created_at: Date;
  updated_at: Date;
}
const TICKET_SQL = `SELECT id, customer_id, order_id, category, state, version, assignee_id, ai, resolution, created_at,
                    updated_at FROM support_tickets`;

interface MessageRow {
  id: string;
  ticket_id: string;
  author: TicketMessage["author"];
  author_id: string | null;
  body: string;
  keyed: boolean;
  params: Record<string, string> | null;
  at: Date;
}

const toMessage = (m: MessageRow): TicketMessage => ({
  id: m.id,
  author: m.author,
  authorId: m.author_id,
  body: m.body,
  keyed: m.keyed,
  ...(m.params ? { params: m.params } : {}),
  at: m.at.toISOString(),
});

/** Tickets with their conversations, newest first (as the simulator lists them). */
async function withMessages(c: Queryable, rows: readonly TicketRow[]): Promise<SupportTicket[]> {
  if (!rows.length) return [];
  const msgs = (
    await c.query<MessageRow>(
      `SELECT id, ticket_id, author, author_id, body, keyed, params, at FROM ticket_messages
        WHERE ticket_id = ANY($1::uuid[]) ORDER BY position`,
      [rows.map((r) => r.id)]
    )
  ).rows;
  return rows
    .map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      orderId: r.order_id,
      category: r.category,
      state: r.state,
      version: r.version,
      assigneeId: r.assignee_id,
      ai: r.ai,
      messages: msgs.filter((m) => m.ticket_id === r.id).map(toMessage),
      resolution: r.resolution,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    }))
    .sort((x, y) => (x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : x.id < y.id ? 1 : -1));
}
const one = async (c: Queryable, r: TicketRow) => (await withMessages(c, [r]))[0]!;

async function ticketRow(c: Queryable, id: string, lock = false) {
  const { rows } = await c.query<TicketRow>(`${TICKET_SQL} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  return rows[0];
}

/** The customer's own ticket; anyone else's is not found. */
async function ownTicket(c: Queryable, userId: string, id: string, lock = false) {
  const t = await ticketRow(c, id, lock);
  if (!t || t.customer_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Ticket not found");
  return t;
}

const cleanMessage = (m: string) => {
  const v = m.trim();
  if (!v) throw new ApiError("VALIDATION_FAILED", "Write a message first");
  return v.slice(0, 1000);
};

async function addMessage(
  c: Queryable,
  ticketId: string,
  author: TicketMessage["author"],
  authorId: string | null,
  body: string,
  keyed = false,
  params?: Record<string, string>
) {
  await c.query(
    `INSERT INTO ticket_messages (id, ticket_id, author, author_id, body, keyed, params, at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), ticketId, author, authorId, body, keyed, params ? JSON.stringify(params) : null, iso()]
  );
}

/**
 * Moves the ticket (the caller holds its lock) to `to`, or keeps its state when `to` is null, and bumps
 * its version. Staying in WAITING_CUSTOMER is the one legal repeat: an agent may reply twice.
 */
async function setTicket(
  c: Queryable,
  t: TicketRow,
  to: SupportTicket["state"] | null,
  cid: string,
  extra: Partial<Pick<TicketRow, "assignee_id" | "resolution">> = {},
  topic?: string
): Promise<TicketRow> {
  if (to && !(to === t.state && to === "WAITING_CUSTOMER")) assertTicketTransition(t.state, to);
  const next: TicketRow = {
    ...t,
    ...extra,
    state: to ?? t.state,
    version: t.version + 1,
    updated_at: new Date(iso()),
  };
  await c.query(
    `UPDATE support_tickets SET state = $2, version = $3, assignee_id = $4, resolution = $5, updated_at = $6
      WHERE id = $1`,
    [
      t.id,
      next.state,
      next.version,
      next.assignee_id,
      next.resolution ? JSON.stringify(next.resolution) : null,
      next.updated_at,
    ]
  );
  await appendEvent(c, {
    topic: topic ?? `ticket.${next.state.toLowerCase()}`,
    aggregateType: "Ticket",
    aggregateId: t.id,
    payload: { state: next.state, version: next.version },
    correlationId: cid,
  });
  return next;
}

/* ---------- the customer ---------- */

export async function listMyTickets(db: Queryable, userId: string) {
  const { rows } = await db.query<TicketRow>(`${TICKET_SQL} WHERE customer_id = $1`, [userId]);
  return withMessages(db, rows);
}

export const getMyTicket = async (db: Queryable, userId: string, id: string) =>
  one(db, await ownTicket(db, userId, id));

/** Opens a request; the AI stand-in triages it and either shares the order's status or hands it to a person. */
export const openTicket = (
  db: Database,
  userId: string,
  input: { orderId: string | null; message: string },
  cid: string
) =>
  db.tx(async (c) => {
    const body = cleanMessage(input.message);
    let order: OrderRow | undefined;
    if (input.orderId) {
      order = (await c.query<OrderRow>(`${ORDER_SQL} WHERE id = $1`, [input.orderId])).rows[0];
      if (!order || order.user_id !== userId) throw new ApiError("RESOURCE_NOT_FOUND", "Order not found");
    }
    const ai = triageSupportMessage(body);
    const at = new Date(iso());
    const t: TicketRow = {
      id: randomUUID(),
      customer_id: userId,
      order_id: order?.id ?? null,
      category: ai.category,
      state: "OPEN",
      version: 1,
      assignee_id: null,
      ai,
      resolution: null,
      created_at: at,
      updated_at: at,
    };
    await c.query(
      `INSERT INTO support_tickets (id, customer_id, order_id, category, state, version, assignee_id, ai, resolution,
                                    created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, NULL, $8, $8)`,
      [t.id, userId, t.order_id, t.category, t.state, t.version, JSON.stringify(ai), at]
    );
    await addMessage(c, t.id, "CUSTOMER", userId, body);
    await appendEvent(c, {
      topic: "ticket.opened",
      aggregateType: "Ticket",
      aggregateId: t.id,
      payload: { orderId: t.order_id, category: ai.category },
      correlationId: cid,
    });
    if (ai.suggestion === "SHARE_STATUS") {
      if (order) await addMessage(c, t.id, "AI", null, "support.ai.status", true, { state: order.state });
      else await addMessage(c, t.id, "AI", null, "support.ai.statusNoOrder", true);
    } else await addMessage(c, t.id, "AI", null, "support.ai.handoff", true, { category: ai.category });
    const next = await setTicket(c, t, "TRIAGED", cid);
    await audit(c, { actorId: userId, command: "ticket.open", outcome: "OK", correlationId: cid });
    return one(c, next);
  });

/** The customer adds a message; a ticket waiting on them goes back to the agent. */
export const replyMyTicket = (db: Database, userId: string, id: string, message: string, cid: string) =>
  db.tx(async (c) => {
    const t = await ownTicket(c, userId, id, true);
    if (t.state === "RESOLVED" || t.state === "CLOSED")
      throw new ApiError("INVALID_TRANSITION", "Reopen the request to add a message", {
        allowedActions: ["REOPEN"],
      });
    await addMessage(c, t.id, "CUSTOMER", userId, cleanMessage(message));
    const next = await setTicket(
      c,
      t,
      t.state === "WAITING_CUSTOMER" ? "ASSIGNED" : null,
      cid,
      {},
      "ticket.customer_replied"
    );
    await audit(c, { actorId: userId, command: "ticket.reply", outcome: "OK", correlationId: cid });
    return one(c, next);
  });

/** The AI's answer solved it. */
export const markMyTicketSolved = (db: Database, userId: string, id: string, cid: string) =>
  db.tx(async (c) => {
    const t = await ownTicket(c, userId, id, true);
    const next = await setTicket(c, t, "RESOLVED", cid, {
      resolution: {
        action: "NO_ACTION",
        amount: null,
        note: "Solved by Panther AI",
        byActorId: userId,
        at: iso(),
      },
    });
    await audit(c, { actorId: userId, command: "ticket.solved", outcome: "OK", correlationId: cid });
    return one(c, next);
  });

export const closeMyTicket = (db: Database, userId: string, id: string, cid: string) =>
  db.tx(async (c) => {
    const next = await setTicket(c, await ownTicket(c, userId, id, true), "CLOSED", cid);
    await audit(c, { actorId: userId, command: "ticket.close", outcome: "OK", correlationId: cid });
    return one(c, next);
  });

/** Reopening needs a message and puts the ticket back in the queue, unassigned. */
export const reopenMyTicket = (db: Database, userId: string, id: string, message: string, cid: string) =>
  db.tx(async (c) => {
    const t = await ownTicket(c, userId, id, true);
    const body = cleanMessage(message);
    const next = await setTicket(c, t, "REOPENED", cid, { assignee_id: null });
    await addMessage(c, t.id, "CUSTOMER", userId, body);
    await audit(c, { actorId: userId, command: "ticket.reopen", outcome: "OK", correlationId: cid });
    return one(c, next);
  });

/* ---------- support ---------- */

async function ticketFor(
  c: Queryable,
  a: Actor,
  id: string,
  action: OpsAction,
  expected?: number,
  lock = false
) {
  authorize(a, action);
  const t = await ticketRow(c, id, lock);
  if (!t) throw new ApiError("RESOURCE_NOT_FOUND", "Ticket not found");
  assertVersion(t.version, expected);
  return t;
}

/** Only the assigned agent works a ticket; an Org Admin may step in. */
const assignedTo = (a: Actor, t: TicketRow) => {
  if (t.assignee_id !== a.id && a.role !== "ORG_ADMIN")
    throw new ApiError("FORBIDDEN_SCOPE", "Assign the ticket to yourself first");
};

export async function listOpsTickets(db: Queryable, a: Actor) {
  authorize(a, "ticket.read");
  return withMessages(db, (await db.query<TicketRow>(TICKET_SQL)).rows);
}

export const getOpsTicket = async (db: Queryable, a: Actor, id: string) =>
  one(db, await ticketFor(db, a, id, "ticket.read"));

export const assignTicket = (db: Database, a: Actor, id: string, expected: number | undefined, cid: string) =>
  db.tx(async (c) => {
    const t = await ticketFor(c, a, id, "ticket.work", expected, true);
    if (t.assignee_id === a.id) throw new ApiError("VALIDATION_FAILED", "Already assigned to you");
    const to = t.state === "TRIAGED" || t.state === "REOPENED" ? "ASSIGNED" : null;
    if (!to && !["ASSIGNED", "WAITING_CUSTOMER", "WAITING_PROVIDER"].includes(t.state))
      throw new ApiError("INVALID_TRANSITION", `A ${t.state} ticket cannot be assigned`, {
        allowedActions: [],
      });
    const next = await setTicket(c, t, to, cid, { assignee_id: a.id }, "ticket.assigned");
    await audit(c, {
      actorId: a.id,
      organizationId: a.organizationId,
      command: "ticket.assign",
      outcome: "OK",
      correlationId: cid,
    });
    return one(c, next);
  });

export const replyOpsTicket = (
  db: Database,
  a: Actor,
  id: string,
  message: string,
  waitForCustomer: boolean,
  expected: number | undefined,
  cid: string
) =>
  db.tx(async (c) => {
    const t = await ticketFor(c, a, id, "ticket.work", expected, true);
    assignedTo(a, t);
    if (!["ASSIGNED", "WAITING_CUSTOMER", "WAITING_PROVIDER"].includes(t.state))
      throw new ApiError("INVALID_TRANSITION", `A ${t.state} ticket cannot take replies`, {
        allowedActions: [],
      });
    await addMessage(c, t.id, "AGENT", a.id, cleanMessage(message));
    const next = await setTicket(
      c,
      t,
      waitForCustomer ? "WAITING_CUSTOMER" : t.state === "ASSIGNED" ? null : "ASSIGNED",
      cid,
      {},
      "ticket.agent_replied"
    );
    await audit(c, {
      actorId: a.id,
      organizationId: a.organizationId,
      command: "ticket.reply",
      outcome: "OK",
      correlationId: cid,
    });
    return one(c, next);
  });

const REFUNDED: OrderRow["state"][] = ["REJECTED", "CANCELLED", "FULFILLMENT_FAILED"];

/**
 * Resolves the ticket (ticket.resolve). A credit needs a linked order and is capped at what is left of
 * its total after earlier credits on it and a refund; it lands in the customer's demo wallet.
 */
export const resolveTicket = (
  db: Database,
  a: Actor,
  id: string,
  res: { action: ResolutionAction; amountMinor?: number; note: string },
  expected: number | undefined,
  cid: string
) =>
  db.tx(async (c) => {
    const t = await ticketFor(c, a, id, "ticket.resolve", expected, true);
    assignedTo(a, t);
    const note = res.note.trim();
    if (!note) throw new ApiError("VALIDATION_FAILED", "A resolution note is required");
    let amount: { currency: string; minorUnits: number } | null = null;
    if (res.action !== "NO_ACTION") {
      // The order row serializes credits on the same order, so two tickets can't both use the room left.
      const o = t.order_id
        ? (await c.query<OrderRow>(`${ORDER_SQL} WHERE id = $1 FOR UPDATE`, [t.order_id])).rows[0]
        : undefined;
      if (!o) throw new ApiError("VALIDATION_FAILED", "This action needs a linked order");
      if (res.action === "CREDIT") {
        const credited = Number(
          (
            await c.query<{ n: string | null }>(
              `SELECT sum(l.amount_minor) AS n FROM ledger_transactions l JOIN support_tickets s ON s.id = l.source_id
                WHERE l.kind = 'CREDIT' AND l.source_type = 'TICKET' AND s.order_id = $1`,
              [o.id]
            )
          ).rows[0]?.n ?? 0
        );
        const refunded = REFUNDED.includes(o.state) ? o.total_minor : 0;
        assertCreditWithinOrder(res.amountMinor ?? 0, Math.max(0, o.total_minor - credited - refunded));
        amount = { currency: o.currency, minorUnits: res.amountMinor! };
      }
    }
    await addMessage(
      c,
      t.id,
      "SYSTEM",
      null,
      `support.resolved.${res.action}`,
      true,
      amount ? { minorUnits: String(amount.minorUnits) } : undefined
    );
    const next = await setTicket(c, t, "RESOLVED", cid, {
      resolution: { action: res.action, amount, note: note.slice(0, 280), byActorId: a.id, at: iso() },
    });
    if (amount) {
      await appendEvent(c, {
        topic: "ticket.credit_simulated",
        aggregateType: "Ticket",
        aggregateId: t.id,
        payload: { orderId: t.order_id, minorUnits: amount.minorUnits, currency: amount.currency },
        correlationId: cid,
      });
      await post(c, {
        userId: t.customer_id,
        kind: "CREDIT",
        amount,
        source: { type: "TICKET", id: t.id },
        reasonKey: "wallet.reason.support_credit",
        from: "support_credits",
        to: walletAccount(t.customer_id),
      });
    }
    await audit(c, {
      actorId: a.id,
      organizationId: a.organizationId,
      command: "ticket.resolve",
      outcome: "OK",
      correlationId: cid,
    });
    return one(c, next);
  });
