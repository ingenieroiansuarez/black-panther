"use client";

import { Button, LoadingSkeleton, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useId, useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { ticketMessageText, ticketTone } from "@/lib/ticket-text";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-035: one help request. The AI can share status; credits and re-deliveries come from a person. */
export default function TicketPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, money, dateTime, errorText, showToast, live } = useApp();
  const ticket = useAsync(() => api.getTicket(id), [api, id, live]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const ids = { msg: useId(), err: useId() };

  const tk = ticket.data;
  if (ticket.loading && !tk) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (ticket.error || !tk) return <ErrorState message={errorText(ticket.error)} onRetry={ticket.reload} />;

  const resolved = tk.state === "RESOLVED";
  const closed = tk.state === "CLOSED";

  const act = async (name: string, fn: () => Promise<unknown>, needsText = false) => {
    if (needsText && !message.trim()) return setError(t("form.required"));
    setBusy(name);
    try {
      ticket.setData((await fn()) as typeof tk);
      setMessage("");
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className="stack" data-testid="ticket-detail">
      <p>
        <Link href="/support">{t("support.back")}</Link>
      </p>
      <div className="panel__head">
        <h1>{t("support.requestOn", { date: dateTime(tk.createdAt) })}</h1>
        <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
      </div>
      <p className="muted">
        {t(`ticket.cat.${tk.category}`)}
        {tk.orderId ? (
          <>
            {" · "}
            <Link href={`/orders/${tk.orderId}`}>{t("support.order")}</Link>
          </>
        ) : null}
      </p>

      <ol className="thread" aria-label={t("support.listTitle")} data-testid="ticket-thread">
        {tk.messages.map((m) => (
          <li key={m.id} className={`thread__msg thread__msg--${m.author}`} data-testid={`msg-${m.author}`}>
            <span className="thread__meta">
              {t(`support.author.${m.author}`)} · {dateTime(m.at)}
            </span>
            {ticketMessageText(m, t, money)}
          </li>
        ))}
      </ol>

      {tk.resolution ? (
        <section className="panel" aria-labelledby="res-title" data-testid="ticket-resolution">
          <h2 id="res-title">{t("support.resolution")}</h2>
          <p>
            {t(`support.resolved.${tk.resolution.action}`, {
              amount: tk.resolution.amount ? money(tk.resolution.amount.minorUnits) : "",
            })}
          </p>
          {tk.resolution.note ? <p className="muted">{tk.resolution.note}</p> : null}
        </section>
      ) : null}

      {closed ? (
        <p className="notice" data-testid="ticket-closed">
          {t("support.closedNote")}
        </p>
      ) : (
        <section className="panel" aria-labelledby="reply-title">
          <h2 id="reply-title">{resolved ? t("support.reopen") : t("support.reply")}</h2>
          {resolved ? <p className="notice">{t("support.resolvedNote")}</p> : null}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void act(
                "send",
                () => (resolved ? api.reopenTicket(tk.id, message) : api.replyTicket(tk.id, message)),
                true
              );
            }}
          >
            <div className={`bp-field${error ? " bp-field--invalid" : ""}`}>
              <label className="bp-field__label" htmlFor={ids.msg}>
                {t("support.message")}
              </label>
              <textarea
                id={ids.msg}
                className="bp-field__input"
                rows={3}
                maxLength={1000}
                value={message}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? ids.err : undefined}
                onChange={(e) => {
                  setMessage(e.target.value);
                  setError(undefined);
                }}
                data-testid="ticket-message"
              />
              {error ? (
                <p id={ids.err} className="bp-field__error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
            <div className="actions">
              <Button type="submit" loading={busy === "send"} disabled={!!busy} data-testid="ticket-send">
                {resolved ? t("support.reopenSend") : t("support.send")}
              </Button>
              {tk.state === "TRIAGED" ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={busy === "solved"}
                  disabled={!!busy}
                  onClick={() => void act("solved", () => api.markTicketSolved(tk.id))}
                  data-testid="ticket-solved"
                >
                  {t("support.solved")}
                </Button>
              ) : null}
              {resolved ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={busy === "close"}
                  disabled={!!busy}
                  onClick={() => void act("close", () => api.closeTicket(tk.id))}
                  data-testid="ticket-close"
                >
                  {t("support.close")}
                </Button>
              ) : null}
            </div>
          </form>
        </section>
      )}
    </article>
  );
}
