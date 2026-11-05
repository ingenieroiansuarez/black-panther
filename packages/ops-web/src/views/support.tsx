"use client";

import { ACTORS } from "@bp/api-client";
import type { Order, ResolutionAction, SupportTicket, TicketMessage } from "@bp/contracts";
import { can } from "@bp/domain";
import type { MessageKey } from "@bp/i18n";
import { Button, StatusBadge, TextField, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";
import { Forbidden } from "./events";
import { shortId } from "./orders";

export function ticketTone(s: SupportTicket["state"]): StatusTone {
  if (s === "RESOLVED" || s === "CLOSED") return "success";
  if (s === "WAITING_CUSTOMER" || s === "WAITING_PROVIDER") return "neutral";
  if (s === "TRIAGED" || s === "REOPENED") return "warning";
  return "info";
}

const actorName = (id: string | null) => ACTORS.find((a) => a.id === id)?.name ?? "";
const ACTIONS: readonly ResolutionAction[] = ["CREDIT", "REDELIVERY", "NO_ACTION"];
const WORKABLE: readonly SupportTicket["state"][] = ["ASSIGNED", "WAITING_CUSTOMER", "WAITING_PROVIDER"];

/** "32.00" -> 3200; anything that is not a positive amount with at most two decimals -> null. */
export function parseAmount(v: string): number | null {
  const m = /^\s*(\d{1,6})(?:\.(\d{1,2}))?\s*$/.exec(v);
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return minor > 0 ? minor : null;
}

/**
 * Support inbox (FLOW-007). Panther AI has already triaged each request; an agent assigns it,
 * replies, and resolves. Credits are simulated and capped at the order total by the adapter.
 */
export function SupportView() {
  const { t, actor } = useOps();
  if (!can(actor, "ticket.read")) return <Forbidden title={t("ops.support.title")} />;
  return <SupportInbox />;
}

function SupportInbox() {
  const { t, dateTime } = useOps();
  const [selected, setSelected] = useState<string | null>(null);
  const q = useOpsQuery(async (ops) => {
    const [tickets, orders] = await Promise.all([ops.listTickets(), ops.listOrders()]);
    return { tickets, orders };
  });
  return (
    <section aria-labelledby="sup-title" className="ops-view">
      <h1 id="sup-title">{t("ops.support.title")}</h1>
      <QueryState
        query={q}
        isEmpty={(d) => d.tickets.length === 0}
        emptyTitle={t("ops.support.empty")}
        emptyBody={t("ops.support.emptyBody")}
      >
        {(d) => {
          const current = d.tickets.find((x) => x.id === selected);
          return (
            <div className="ops-inbox">
              <ul className="ops-cards" data-testid="ticket-inbox">
                {d.tickets.map((tk) => (
                  <li key={tk.id}>
                    <button
                      type="button"
                      className="ops-card ops-card--button"
                      aria-pressed={tk.id === selected}
                      onClick={() => setSelected(tk.id)}
                      data-testid={`ticket-${tk.id}`}
                    >
                      <span className="ops-card__head">
                        <strong>{t(`ticket.cat.${tk.category}`)}</strong>
                        <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
                      </span>
                      <span className="ops-muted">
                        {dateTime(tk.createdAt)} ·{" "}
                        {tk.assigneeId
                          ? t("ops.support.assignedTo", { name: actorName(tk.assigneeId) })
                          : t("ops.support.unassigned")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {current ? (
                <TicketDetail
                  key={`${current.id}:${current.version}`}
                  ticket={current}
                  order={d.orders.find((o) => o.id === current.orderId)}
                />
              ) : (
                <p className="ops-muted">{t("ops.support.select")}</p>
              )}
            </div>
          );
        }}
      </QueryState>
    </section>
  );
}

function messageText(m: TicketMessage, t: ReturnType<typeof useOps>["t"], money: (n: number) => string) {
  if (!m.keyed) return m.body;
  const p = m.params ?? {};
  const params: Record<string, string> = { ...p };
  if (p.state) params.state = t(`status.${p.state}` as MessageKey);
  if (p.category) params.category = t(`ticket.cat.${p.category}` as MessageKey);
  if (p.minorUnits) params.amount = money(Number(p.minorUnits));
  return t(m.body as MessageKey, params);
}

function TicketDetail({ ticket: tk, order }: { ticket: SupportTicket; order?: Order }) {
  const { t, ops, actor, money, dateTime } = useOps();
  const { run, busy } = useCommand();
  const [reply, setReply] = useState("");
  const [wait, setWait] = useState(true);
  const [action, setAction] = useState<ResolutionAction>("NO_ACTION");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const canWork = can(actor, "ticket.work");
  const mine = tk.assigneeId === actor.id || actor.role === "ORG_ADMIN";
  const open = !["RESOLVED", "CLOSED"].includes(tk.state);
  const canAssign = canWork && open && tk.assigneeId !== actor.id;
  const working = canWork && mine && WORKABLE.includes(tk.state);

  const sendReply = async () => {
    if (!reply.trim()) return setErrors({ reply: t("ops.reason.required") });
    if (await run("reply", () => ops.replyTicket(tk.id, reply, wait, tk.version))) setReply("");
  };
  const resolve = async () => {
    const next: Record<string, string> = {};
    const minor = action === "CREDIT" ? parseAmount(amount) : null;
    if (action === "CREDIT" && (minor === null || (order && minor > order.total.minorUnits)))
      next.amount = t("ops.support.amountInvalid");
    if (!note.trim()) next.note = t("ops.reason.required");
    setErrors(next);
    if (Object.keys(next).length) return;
    await run("resolve", () =>
      ops.resolveTicket(
        tk.id,
        { action, ...(minor !== null ? { amountMinor: minor } : {}), note },
        tk.version
      )
    );
  };

  return (
    <article className="ops-group" aria-labelledby="tk-title" data-testid="ticket-detail">
      <div className="ops-card__head">
        <h2 id="tk-title">{t(`ticket.cat.${tk.category}`)}</h2>
        <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
      </div>
      <p className="ops-muted">
        {tk.ai.requiresHuman ? t("ops.support.needsHuman") : t("ops.support.aiHandled")} ·{" "}
        {tk.assigneeId
          ? t("ops.support.assignedTo", { name: actorName(tk.assigneeId) })
          : t("ops.support.unassigned")}
      </p>
      <p data-testid="ticket-order">
        {order
          ? t("ops.support.order", {
              order: shortId(order.id),
              state: t(`status.${order.state}`),
              total: money(order.total.minorUnits),
            })
          : t("ops.support.noOrder")}
      </p>

      <ol className="ops-thread" aria-label={t("ops.support.title")}>
        {tk.messages.map((m) => (
          <li key={m.id} className={`ops-thread__msg ops-thread__msg--${m.author}`}>
            <span className="ops-muted">
              {m.author === "CUSTOMER" ? t("support.agentView.CUSTOMER") : t(`support.author.${m.author}`)}
              {m.author === "AGENT" && m.authorId ? ` (${actorName(m.authorId)})` : ""} · {dateTime(m.at)}
            </span>
            <span>{messageText(m, t, money)}</span>
          </li>
        ))}
      </ol>

      {!canWork ? (
        <p className="ops-muted" data-testid="ticket-readonly">
          {t("ops.support.readOnly")}
        </p>
      ) : null}
      {canAssign ? (
        <div className="ops-actions">
          <Button
            loading={busy === "assign"}
            onClick={() => void run("assign", () => ops.assignTicket(tk.id, tk.version))}
            data-testid="ticket-assign"
          >
            {t("ops.support.assign")}
          </Button>
        </div>
      ) : null}
      {canWork && open && !mine ? <p className="ops-muted">{t("ops.support.assignFirst")}</p> : null}

      {working ? (
        <>
          <form
            className="ops-inline-form"
            aria-label={t("ops.support.reply")}
            onSubmit={(e) => {
              e.preventDefault();
              void sendReply();
            }}
          >
            <TextField
              label={t("ops.support.reply")}
              value={reply}
              maxLength={1000}
              error={errors.reply}
              onChange={(e) => {
                setReply(e.target.value);
                setErrors({});
              }}
              data-testid="ticket-reply"
            />
            <label className="ops-field ops-field--inline">
              <input type="checkbox" checked={wait} onChange={(e) => setWait(e.target.checked)} />
              <span>{t("ops.support.waitForCustomer")}</span>
            </label>
            <div className="ops-actions">
              <Button type="submit" loading={busy === "reply"} data-testid="ticket-reply-send">
                {t("ops.support.send")}
              </Button>
            </div>
          </form>

          {can(actor, "ticket.resolve") ? (
            <form
              className="ops-inline-form"
              aria-label={t("ops.support.resolve")}
              onSubmit={(e) => {
                e.preventDefault();
                void resolve();
              }}
              data-testid="ticket-resolve-form"
            >
              <label className="ops-field">
                <span>{t("ops.support.action")}</span>
                <select
                  value={action}
                  onChange={(e) => setAction(e.target.value as ResolutionAction)}
                  data-testid="ticket-action"
                >
                  {ACTIONS.filter((a) => a === "NO_ACTION" || order).map((a) => (
                    <option key={a} value={a}>
                      {t(`ops.support.action.${a}`)}
                    </option>
                  ))}
                </select>
              </label>
              {action === "CREDIT" && order ? (
                <TextField
                  label={t("ops.support.amount")}
                  hint={t("ops.support.amountHint", { total: money(order.total.minorUnits) })}
                  inputMode="decimal"
                  value={amount}
                  error={errors.amount}
                  onChange={(e) => setAmount(e.target.value)}
                  data-testid="ticket-amount"
                />
              ) : null}
              <TextField
                label={t("ops.support.note")}
                value={note}
                maxLength={280}
                error={errors.note}
                onChange={(e) => setNote(e.target.value)}
                data-testid="ticket-note"
              />
              <div className="ops-actions">
                <Button type="submit" loading={busy === "resolve"} data-testid="ticket-resolve">
                  {t("ops.support.resolveSend")}
                </Button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}

      {tk.resolution ? (
        <p data-testid="ticket-resolution">
          <strong>{t("support.resolution")}:</strong>{" "}
          {t(`support.resolved.${tk.resolution.action}`, {
            amount: tk.resolution.amount ? money(tk.resolution.amount.minorUnits) : "",
          })}{" "}
          {tk.resolution.note}
        </p>
      ) : null}
    </article>
  );
}
