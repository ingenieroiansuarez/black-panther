"use client";

import type { Booking, BookingState } from "@bp/contracts";
import { can } from "@bp/domain";
import { Button, EmptyState, StatusBadge, TextField, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState, useOpsLink } from "../shell";
import { shortId } from "./orders";

const ACTIVE: readonly BookingState[] = ["CONFIRMED", "CHECKED_IN", "IN_PROGRESS"];

export function bookingTone(s: BookingState): StatusTone {
  if (s === "COMPLETED") return "success";
  if (s === "PENDING_ACCEPTANCE") return "brand";
  if (s === "DECLINED" || s === "EXPIRED" || s === "CANCELLED" || s === "DISPUTED") return "danger";
  return "info";
}

/** Professional view: answer manual requests (conflict-checked by the adapter), then work the job. */
export function BookingsView() {
  const { t } = useOps();
  const q = useOpsQuery((ops) => ops.listBookings());
  return (
    <section aria-labelledby="bk-title" className="ops-view">
      <h1 id="bk-title">{t("ops.bookings.title")}</h1>
      <QueryState
        query={q}
        isEmpty={(d) => d.length === 0}
        emptyTitle={t("ops.bookings.empty")}
        emptyBody={t("ops.orders.emptyBody")}
      >
        {(all) => {
          const requests = all.filter((b) => b.state === "PENDING_ACCEPTANCE");
          const upcoming = all.filter((b) => ACTIVE.includes(b.state));
          const history = all.filter((b) => b.state !== "PENDING_ACCEPTANCE" && !ACTIVE.includes(b.state));
          return (
            <>
              <Group
                title={t("ops.bookings.requests")}
                empty={t("ops.bookings.noRequests")}
                items={requests}
                testId="bk-requests"
              />
              <Group
                title={t("ops.bookings.upcoming")}
                empty={t("ops.bookings.noUpcoming")}
                items={upcoming}
                testId="bk-upcoming"
              />
              {history.length ? (
                <Group title={t("ops.bookings.history")} empty="" items={history} testId="bk-history" />
              ) : null}
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

function Group({
  title,
  empty,
  items,
  testId,
}: {
  title: string;
  empty: string;
  items: Booking[];
  testId: string;
}) {
  return (
    <div className="ops-group" data-testid={testId}>
      <h2>{title}</h2>
      {items.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <ul className="ops-cards">
          {items.map((b) => (
            <BookingCard key={b.id} booking={b} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function BookingCard({ booking: b }: { booking: Booking }) {
  const { t, ops, dateTime, actor } = useOps();
  const order = useOpsQuery(async (o) => {
    if (!can(actor, "booking.decide")) return null;
    return (await o.listOrders()).find((x) => x.id === b.orderId) ?? null;
  }).data;
  const cancelPending = order?.state === "CANCEL_REQUESTED";
  // Platform roles see bookings read-only; the adapter refuses them regardless (docs/12).
  const canDecide = can(actor, "booking.decide");
  const canWork = can(actor, "booking.work");
  const L = useOpsLink();
  const { run, busy } = useCommand();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const key = (k: string) => `${b.id}:${k}`;
  const act = (
    k: string,
    label: string,
    fn: () => Promise<unknown>,
    variant: "primary" | "secondary" = "primary"
  ) => (
    <Button
      variant={variant}
      loading={busy === key(k)}
      onClick={() => void run(key(k), fn)}
      data-testid={`bk-${k}`}
    >
      {label}
    </Button>
  );

  return (
    <li className="ops-card" data-testid={`booking-${b.id}`}>
      <div className="ops-card__head">
        <strong>
          <L href={`/bookings/${b.id}`}>{b.title}</L>
        </strong>
        <StatusBadge tone={bookingTone(b.state)} label={t(`booking.${b.state}`)} />
      </div>
      <p>{t("ops.bookings.when", { start: dateTime(b.start), hours: b.hours })}</p>
      <p className="ops-muted">
        {t("ops.col.order")} {shortId(b.orderId)}
      </p>
      {b.declineReason ? <p className="ops-muted">{b.declineReason}</p> : null}
      <div className="ops-actions">
        {canDecide && cancelPending && order ? (
          <>
            <p className="ops-muted">{t("ops.bookings.cancelPending")}</p>
            {act(
              "approve-cancel",
              t("ops.orders.approveCancel"),
              () => ops.decideCancellation(order.id, true, order.version),
              "secondary"
            )}
            {act(
              "deny-cancel",
              t("ops.orders.denyCancel"),
              () => ops.decideCancellation(order.id, false, order.version),
              "secondary"
            )}
          </>
        ) : null}
        {canDecide && b.state === "PENDING_ACCEPTANCE" && !declining && !cancelPending ? (
          <>
            {act("accept", t("ops.bookings.accept"), () => ops.acceptBooking(b.id, b.version))}
            <Button variant="secondary" onClick={() => setDeclining(true)} data-testid="bk-decline">
              {t("ops.bookings.decline")}
            </Button>
          </>
        ) : null}
        {canWork && b.state === "CONFIRMED" && !cancelPending
          ? act("checkin", t("ops.bookings.checkIn"), () => ops.checkInBooking(b.id, b.version))
          : null}
        {canWork && b.state === "CHECKED_IN"
          ? act("start", t("ops.bookings.start"), () => ops.startBooking(b.id, b.version))
          : null}
        {canWork && b.state === "IN_PROGRESS"
          ? act("complete", t("ops.bookings.complete"), () => ops.completeBooking(b.id, b.version))
          : null}
      </div>
      {canDecide && declining && b.state === "PENDING_ACCEPTANCE" ? (
        <form
          className="ops-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) return setReasonError(t("ops.reason.required"));
            void run(key("decline"), () => ops.declineBooking(b.id, reason, b.version)).then(
              (ok) => ok && setDeclining(false)
            );
          }}
        >
          <TextField
            label={t("ops.bookings.declineReason")}
            value={reason}
            maxLength={280}
            error={reasonError}
            onChange={(e) => {
              setReason(e.target.value);
              setReasonError(undefined);
            }}
            data-testid="bk-decline-reason"
          />
          <div className="ops-actions">
            <Button
              type="submit"
              variant="destructive"
              loading={busy === key("decline")}
              data-testid="bk-decline-confirm"
            >
              {t("ops.bookings.confirmDecline")}
            </Button>
            <Button type="button" variant="tertiary" onClick={() => setDeclining(false)}>
              {t("ops.cancel")}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** SCR-PR-009/010/017: one booking with accept/decline and check-in, start and complete. */
export function BookingDetailView({ id, backHref = "/" }: { id: string; backHref?: string }) {
  const { t, dateTime } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(async (ops) => (await ops.listBookings()).find((b) => b.id === id) ?? null);
  return (
    <section aria-labelledby="bd-title" className="ops-view">
      <p>
        <L href={backHref}>{t("ops.bookings.back")}</L>
      </p>
      <h1 id="bd-title">{t("ops.bookings.detail", { id: shortId(id) })}</h1>
      <QueryState
        query={q}
        isEmpty={(b) => !b}
        emptyTitle={t("ops.bookings.notFound")}
        emptyBody={t("ops.orders.notFoundBody")}
      >
        {(b) => (
          <>
            <ul className="ops-cards" data-testid="booking-detail">
              <BookingCard booking={b!} />
            </ul>
            <p className="ops-muted">
              {t("ops.bookings.window", { start: dateTime(b!.start), end: dateTime(b!.end) })}
            </p>
            <p className="ops-muted">{t("ops.bookings.requested", { date: dateTime(b!.createdAt) })}</p>
          </>
        )}
      </QueryState>
    </section>
  );
}

const DAY_FMT = (locale: string) =>
  new Intl.DateTimeFormat(locale === "es" ? "es-US" : "en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "America/Los_Angeles",
  });

/** SCR-PR-006: upcoming and pending bookings grouped by San Diego calendar day. */
export function CalendarView() {
  const { t, locale } = useOps();
  const q = useOpsQuery((ops) => ops.listBookings());
  return (
    <section aria-labelledby="cal-title" className="ops-view">
      <h1 id="cal-title">{t("ops.calendar.title")}</h1>
      <p className="ops-muted">{t("ops.calendar.intro")}</p>
      <QueryState
        query={q}
        isEmpty={(d) => !d.some((b) => b.state === "PENDING_ACCEPTANCE" || ACTIVE.includes(b.state))}
        emptyTitle={t("ops.calendar.empty")}
        emptyBody={t("ops.calendar.emptyBody")}
      >
        {(all) => {
          const fmt = DAY_FMT(locale);
          const days = new Map<string, Booking[]>();
          for (const b of all.filter((x) => x.state === "PENDING_ACCEPTANCE" || ACTIVE.includes(x.state))) {
            const day = fmt.format(new Date(b.start));
            days.set(day, [...(days.get(day) ?? []), b]);
          }
          return (
            <div data-testid="calendar">
              {[...days].map(([day, items]) => (
                <div key={day} className="ops-group" data-testid="calendar-day">
                  <h2>{day}</h2>
                  <ul className="ops-cards">
                    {items.map((b) => (
                      <BookingCard key={b.id} booking={b} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          );
        }}
      </QueryState>
    </section>
  );
}
