"use client";

import { canRequestCancel, isTerminal, ORDER_PROGRESS } from "@bp/domain";
import { Button, LoadingSkeleton, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState, orderTone, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";
import { SubstitutionPanel } from "./substitutions";
import { TrackingPanel } from "./tracking";

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, money, dateTime, errorText, showToast, live, sharedUrl } = useApp();
  const providerName = useProviders();
  const order = useAsync(() => api.getOrder(id), [api, id, live]);
  const addresses = useAsync(() => api.listAddresses(), [api]);
  const subs = useAsync(() => api.listSubstitutions(), [api, id, live]);
  const tracking = useAsync(() => api.getOrderTracking(id), [api, id, live]);
  const [busy, setBusy] = useState(false);

  const o = order.data;
  if (order.loading && !o) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (order.error || !o) return <ErrorState message={errorText(order.error)} onRetry={order.reload} />;

  const reached = new Map(o.history.map((h) => [h.state, h.at]));
  const offPath = !ORDER_PROGRESS.includes(o.state);
  const address = addresses.data?.find((a) => a.id === o.addressId);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      order.setData(await api.getOrder(id));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="order-detail" data-testid="order-detail">
      <p>
        <Link href="/orders">{t("orders.title")}</Link>
      </p>
      <h1>{providerName(o.providerId)}</h1>
      <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />

      <SubstitutionPanel
        order={o}
        subs={subs.data ?? []}
        onChanged={() => {
          order.reload();
          subs.reload();
        }}
      />

      <TrackingPanel tracking={tracking.data} />

      <section className="panel" aria-labelledby="tl-title">
        <h2 id="tl-title">{t("orders.timeline")}</h2>
        <ol className="timeline" data-testid="order-timeline">
          {ORDER_PROGRESS.map((s) => {
            const at = reached.get(s);
            const current = s === o.state;
            return (
              <li
                key={s}
                className={`timeline__step${at ? " is-done" : ""}${current ? " is-current" : ""}`}
                aria-current={current ? "step" : undefined}
              >
                <span className="timeline__dot" aria-hidden="true" />
                <span className="timeline__label">{t(`status.${s}`)}</span>
                {at ? <span className="timeline__time">{dateTime(at)}</span> : null}
              </li>
            );
          })}
          {offPath ? (
            <li className="timeline__step is-done is-current" aria-current="step">
              <span className="timeline__dot" aria-hidden="true" />
              <span className="timeline__label">{t(`status.${o.state}`)}</span>
              <span className="timeline__time">{dateTime(o.history[o.history.length - 1]!.at)}</span>
            </li>
          ) : null}
        </ol>
      </section>

      <section className="panel" aria-labelledby="ol-title">
        <h2 id="ol-title">{t("orders.detail")}</h2>
        <ul>
          {o.lines.map((l) => (
            <li key={l.itemId}>
              {l.quantity} × {l.title} · {money(l.unitPrice.minorUnits * l.quantity)}
            </li>
          ))}
        </ul>
        <p>
          {t("checkout.summary.total")}: <strong>{money(o.total.minorUnits)}</strong>
        </p>
        <p>
          {t("orders.deliverTo")}: {address ? `${address.label} · ${address.line1}` : "…"}
        </p>
        <p>
          {t("orders.when")}:{" "}
          {o.window.kind === "ASAP" ? t("checkout.schedule.asap") : dateTime(o.window.start ?? o.createdAt)}
        </p>
      </section>

      <div className="order-actions">
        <Link href={`/support?order=${o.id}`} className="bp-btn bp-btn--secondary" data-testid="order-help">
          {t("orders.getHelp")}
        </Link>
        {canRequestCancel(o.state) ? (
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void act(() => api.requestOrderCancel(o.id))}
            data-testid="order-cancel"
          >
            {t("orders.requestCancel")}
          </Button>
        ) : isTerminal(o.state) ? null : (
          <p className="notice">{t("orders.cancelNotAllowed")}</p>
        )}
      </div>

      {sharedUrl !== null || isTerminal(o.state) ? null : (
        <section className="panel panel--sim" aria-labelledby="sim-title">
          <h2 id="sim-title">{t("sim.title")}</h2>
          <p className="notice">{t("orders.simNotice")}</p>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void act(() => api.sim.advanceOrders())}
            data-testid="order-advance"
          >
            {t("orders.simAdvance")}
          </Button>
        </section>
      )}
    </article>
  );
}
