"use client";

import { Button, EmptyState, LoadingSkeleton, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useId, useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState, useProviders } from "@/lib/catalog-view";
import { ticketMessageText, ticketTone } from "@/lib/ticket-text";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-034: help center. Panther AI triages; money and goods decisions go to a person. */
function SupportCenter() {
  const { api, t, money, dateTime, errorText, showToast, live } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const providerName = useProviders();
  const tickets = useAsync(() => api.listTickets(), [api, live]);
  const orders = useAsync(() => api.listOrders(), [api, live]);
  const [orderId, setOrderId] = useState(params.get("order") ?? "");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { order: useId(), msg: useId(), hint: useId(), err: useId() };

  const submit = async () => {
    if (!message.trim()) return setError(t("form.required"));
    setBusy(true);
    try {
      const tk = await api.openTicket({ orderId: orderId || null, message });
      router.push(`/support/${tk.id}`);
    } catch (e) {
      showToast(errorText(e));
      setBusy(false);
    }
  };

  return (
    <>
      <h1>{t("support.title")}</h1>
      <p className="lede">{t("support.intro")}</p>

      <section className="panel" aria-labelledby="new-ticket">
        <h2 id="new-ticket">{t("support.new")}</h2>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          data-testid="support-form"
        >
          <div className="bp-field">
            <label className="bp-field__label" htmlFor={ids.order}>
              {t("support.order")}
            </label>
            <select
              id={ids.order}
              className="bp-field__input"
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              data-testid="support-order"
            >
              <option value="">{t("support.orderNone")}</option>
              {(orders.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {`${providerName(o.providerId)} · ${dateTime(o.createdAt)} · ${t(`status.${o.state}`)}`}
                </option>
              ))}
            </select>
          </div>
          <div className={`bp-field${error ? " bp-field--invalid" : ""}`}>
            <label className="bp-field__label" htmlFor={ids.msg}>
              {t("support.message")}
            </label>
            <textarea
              id={ids.msg}
              className="bp-field__input"
              rows={4}
              maxLength={1000}
              value={message}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${ids.hint}${error ? ` ${ids.err}` : ""}`}
              onChange={(e) => {
                setMessage(e.target.value);
                setError(undefined);
              }}
              data-testid="support-message"
            />
            <p id={ids.hint} className="bp-field__hint">
              {t("support.messageHint")}
            </p>
            {error ? (
              <p id={ids.err} className="bp-field__error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <Button type="submit" loading={busy} data-testid="support-submit">
            {t("support.submit")}
          </Button>
        </form>
      </section>

      <section aria-labelledby="ticket-list">
        <h2 id="ticket-list">{t("support.listTitle")}</h2>
        {tickets.loading && !tickets.data ? (
          <LoadingSkeleton label={t("common.loading")} lines={3} />
        ) : tickets.error ? (
          <ErrorState message={errorText(tickets.error)} onRetry={tickets.reload} />
        ) : !tickets.data?.length ? (
          <EmptyState title={t("support.empty")} body={t("support.emptyBody")} testId="support-empty" />
        ) : (
          <ul className="card-list" data-testid="ticket-list">
            {tickets.data.map((tk) => (
              <li key={tk.id}>
                <Link href={`/support/${tk.id}`} className="card-link" data-testid="ticket-card">
                  <span className="card-link__head">
                    <strong>{t("support.requestOn", { date: dateTime(tk.createdAt) })}</strong>
                    <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
                  </span>
                  <span>{t(`ticket.cat.${tk.category}`)}</span>
                  <span className="muted">{ticketMessageText(tk.messages.at(-1)!, t, money)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function SupportPage() {
  return (
    <Suspense>
      <SupportCenter />
    </Suspense>
  );
}
