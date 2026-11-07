"use client";

import type { BookingState } from "@bp/contracts";
import {
  BOOKING_PROGRESS,
  canRequestCancel,
  isServiceOnly,
  isTerminal,
  ORDER_PROGRESS,
  orderStatusKey,
  serviceStage,
} from "@bp/domain";
import { Button, LoadingSkeleton, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { bookingTone, ErrorState, orderTone, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";
import { SubstitutionPanel } from "./substitutions";
import { TrackingPanel } from "./tracking";

/** Booking steps for the timeline; a booking that ended early shows where it stopped. */
const serviceSteps = (stage: BookingState): BookingState[] =>
  BOOKING_PROGRESS.includes(stage) ? [...BOOKING_PROGRESS] : [BOOKING_PROGRESS[0]!, stage];

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, money, dateTime, errorText, showToast, live, sharedUrl } = useApp();
  const providerName = useProviders();
  const order = useAsync(() => api.getOrder(id), [api, id, live]);
  const addresses = useAsync(() => api.listAddresses(), [api]);
  const subs = useAsync(() => api.listSubstitutions(), [api, id, live]);
  const tracking = useAsync(() => api.getOrderTracking(id), [api, id, live]);
  const bookings = useAsync(() => api.listOrderBookings(id), [api, id, live]);
  const [busy, setBusy] = useState(false);

  const o = order.data;
  if (order.loading && !o) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (order.error || !o) return <ErrorState message={errorText(order.error)} onRetry={order.reload} />;

  const reached = new Map(o.history.map((h) => [h.state, h.at]));
  const offPath = !ORDER_PROGRESS.includes(o.state);
  const address = addresses.data?.find((a) => a.id === o.addressId);
  // An order of services only is followed as a booking, not a delivery (ADR-027 rule 4).
  const service = isServiceOnly(o.lines);
  const booked = bookings.data ?? [];
  const stage = serviceStage(booked);
  const firstStart = booked.map((b) => b.start).sort()[0];

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      order.setData(await api.getOrder(id));
      bookings.reload();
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
      <StatusBadge tone={orderTone(o.state)} label={t(orderStatusKey(o))} />

      <SubstitutionPanel
        order={o}
        subs={subs.data ?? []}
        onChanged={() => {
          order.reload();
          subs.reload();
        }}
      />

      {service ? null : <TrackingPanel tracking={tracking.data} />}

      {booked.length ? (
        <section className="panel" aria-labelledby="bk-title" data-testid="order-bookings">
          <h2 id="bk-title">{t("orders.bookings")}</h2>
          <ul className="booking-list">
            {booked.map((b) => (
              <li key={b.id} data-testid={`order-booking-${b.itemId}`}>
                <strong>{b.title}</strong>{" "}
                <StatusBadge tone={bookingTone(b.state)} label={t(`booking.${b.state}`)} />
                <br />
                {t("orders.bookingSlot", {
                  start: dateTime(b.start),
                  end: dateTime(b.end),
                  hours: b.hours,
                })}
                {b.state === "PENDING_ACCEPTANCE" ? (
                  <span className="notice"> {t("orders.bookingWaiting")}</span>
                ) : null}
                {b.declineReason ? <span className="notice"> {b.declineReason}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {service && stage ? (
        <section className="panel" aria-labelledby="tl-title">
          <h2 id="tl-title">{t("orders.timeline")}</h2>
          <ol className="timeline" data-testid="order-timeline">
            {serviceSteps(stage).map((st, i, steps) => {
              const current = st === stage;
              const done = i <= steps.indexOf(stage);
              return (
                <li
                  key={st}
                  className={`timeline__step${done ? " is-done" : ""}${current ? " is-current" : ""}`}
                  aria-current={current ? "step" : undefined}
                >
                  <span className="timeline__dot" aria-hidden="true" />
                  <span className="timeline__label">{t(`booking.${st}`)}</span>
                </li>
              );
            })}
          </ol>
        </section>
      ) : (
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
      )}

      <section className="panel" aria-labelledby="ol-title">
        <h2 id="ol-title">{t("orders.detail")}</h2>
        <ul>
          {o.lines.map((l) => (
            <li key={l.itemId}>
              {l.kind === "SERVICE" ? t("orders.lineHours", { hours: l.quantity }) : `${l.quantity} ×`}{" "}
              {l.title} · {money(l.unitPrice.minorUnits * l.quantity)}
            </li>
          ))}
        </ul>
        <p>
          {t("checkout.summary.total")}: <strong>{money(o.total.minorUnits)}</strong>
        </p>
        <p>
          {t(service ? "orders.serviceAt" : "orders.deliverTo")}:{" "}
          {address ? `${address.label} · ${address.line1}` : "…"}
        </p>
        <p>
          {t("orders.when")}:{" "}
          {service && firstStart
            ? dateTime(firstStart)
            : o.window.kind === "ASAP"
              ? t("checkout.schedule.asap")
              : dateTime(o.window.start ?? o.createdAt)}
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
