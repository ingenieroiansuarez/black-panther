"use client";

import type { Booking, BookingState } from "@bp/contracts";
import { Button, EmptyState, StatusBadge, TextField, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";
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

function BookingCard({ booking: b }: { booking: Booking }) {
  const { t, ops, dateTime } = useOps();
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
        <strong>{b.title}</strong>
        <StatusBadge tone={bookingTone(b.state)} label={t(`booking.${b.state}`)} />
      </div>
      <p>{t("ops.bookings.when", { start: dateTime(b.start), hours: b.hours })}</p>
      <p className="ops-muted">
        {t("ops.col.order")} {shortId(b.orderId)}
      </p>
      {b.declineReason ? <p className="ops-muted">{b.declineReason}</p> : null}
      <div className="ops-actions">
        {b.state === "PENDING_ACCEPTANCE" && !declining ? (
          <>
            {act("accept", t("ops.bookings.accept"), () => ops.acceptBooking(b.id, b.version))}
            <Button variant="secondary" onClick={() => setDeclining(true)} data-testid="bk-decline">
              {t("ops.bookings.decline")}
            </Button>
          </>
        ) : null}
        {b.state === "CONFIRMED"
          ? act("checkin", t("ops.bookings.checkIn"), () => ops.checkInBooking(b.id, b.version))
          : null}
        {b.state === "CHECKED_IN"
          ? act("start", t("ops.bookings.start"), () => ops.startBooking(b.id, b.version))
          : null}
        {b.state === "IN_PROGRESS"
          ? act("complete", t("ops.bookings.complete"), () => ops.completeBooking(b.id, b.version))
          : null}
      </div>
      {declining && b.state === "PENDING_ACCEPTANCE" ? (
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
