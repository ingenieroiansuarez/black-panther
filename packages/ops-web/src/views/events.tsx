"use client";

import type { EventRecord, EventRevision, EventState } from "@bp/contracts";
import { can, EVENT_TRANSITIONS } from "@bp/domain";
import { Button, StatusBadge, TextField, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";

export function eventTone(s: EventState): StatusTone {
  if (s === "COMPLETED") return "success";
  if (s === "CANCELLED") return "danger";
  if (s === "ON_HOLD") return "warning";
  if (s === "LIVE") return "brand";
  return "info";
}

export function revisionTone(s: EventRevision["state"]): StatusTone {
  if (s === "APPLIED" || s === "APPROVED") return "success";
  if (s === "REJECTED" || s === "CONFLICT") return "danger";
  if (s === "REVIEWING") return "warning";
  return "neutral";
}

/** Forward steps the events team drives from this view; cancelling has its own form below. */
const ADVANCE: readonly ("PREPARING" | "LIVE" | "COMPLETED")[] = ["PREPARING", "LIVE", "COMPLETED"];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Shown when the actor's role cannot read a view's records; the adapter refuses them anyway. */
export function Forbidden({ title }: { title: string }) {
  const { t } = useOps();
  return (
    <section className="ops-view" aria-label={title}>
      <h1>{title}</h1>
      <p className="ops-warning" role="status" data-testid="view-forbidden">
        {t("error.FORBIDDEN_SCOPE")}
      </p>
    </section>
  );
}

/**
 * Event approvals (FLOW-006): impact before approval, approve applies atomically when the base
 * version is still current, otherwise the revision becomes CONFLICT. Support sees it read-only.
 */
export function EventsView() {
  const { t, actor } = useOps();
  if (!can(actor, "event.read")) return <Forbidden title={t("ops.events.title")} />;
  return <EventsBoard />;
}

function EventsBoard() {
  const { t, actor, dateTime } = useOps();
  const canApprove = can(actor, "event.approve");
  const q = useOpsQuery(async (ops) => {
    const [events, revisions] = await Promise.all([ops.listEvents(), ops.listEventRevisions()]);
    return { events, revisions };
  });
  return (
    <section aria-labelledby="ev-title" className="ops-view">
      <h1 id="ev-title">{t("ops.events.title")}</h1>
      {!canApprove ? (
        <p className="ops-muted" data-testid="events-readonly">
          {t("ops.events.readOnly")}
        </p>
      ) : null}
      <QueryState
        query={q}
        isEmpty={(d) => d.events.length === 0}
        emptyTitle={t("ops.events.empty")}
        emptyBody={t("ops.events.emptyBody")}
      >
        {(d) => {
          const byId = new Map(d.events.map((e) => [e.id, e]));
          const pending = d.revisions.filter((r) => r.state === "REVIEWING");
          const decided = d.revisions.filter((r) => r.state !== "REVIEWING").slice(0, 10);
          return (
            <>
              <div className="ops-group">
                <h2>{t("ops.events.pending")}</h2>
                {pending.length === 0 ? (
                  <p className="ops-muted" data-testid="revisions-pending-empty">
                    {t("ops.events.pendingEmpty")}
                  </p>
                ) : (
                  <ul className="ops-cards" data-testid="revisions-pending">
                    {pending.map((r) => (
                      <RevisionCard
                        key={r.id}
                        revision={r}
                        event={byId.get(r.eventId)}
                        canApprove={canApprove}
                      />
                    ))}
                  </ul>
                )}
              </div>
              <div className="ops-group">
                <h2>{t("ops.events.all")}</h2>
                <ul className="ops-cards" data-testid="events-list">
                  {d.events.map((e) => (
                    <EventCard key={e.id} event={e} />
                  ))}
                </ul>
              </div>
              {decided.length ? (
                <div className="ops-group">
                  <h2>{t("ops.events.recent")}</h2>
                  <ul className="ops-list" data-testid="revisions-decided">
                    {decided.map((r) => (
                      <li key={r.id}>
                        <StatusBadge tone={revisionTone(r.state)} label={t(`revision.${r.state}`)} />{" "}
                        {byId.get(r.eventId)?.details.title ?? ""} · {dateTime(r.decidedAt ?? r.createdAt)}
                        {r.decisionNote ? ` · ${r.decisionNote}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

export function RevisionImpactList({ revision: r }: { revision: EventRevision }) {
  const { t, money } = useOps();
  return (
    <ul className="ops-lines" data-testid="revision-impact">
      <li>
        {t("event.impact", {
          before: money(r.impact.quoteBefore.minorUnits),
          after: money(r.impact.quoteAfter.minorUnits),
        })}
      </li>
      {r.impact.guestDelta ? (
        <li>{t("event.impactGuests", { delta: signed(r.impact.guestDelta) })}</li>
      ) : null}
      {r.impact.durationDelta ? (
        <li>{t("event.impactHours", { delta: signed(r.impact.durationDelta) })}</li>
      ) : null}
      {r.impact.timeChanged ? <li>{t("event.impactTime")}</li> : null}
      {r.impact.venueChanged ? <li>{t("event.impactVenue")}</li> : null}
      {r.impact.itemsChanged ? <li>{t("event.impactItems")}</li> : null}
    </ul>
  );
}

function RevisionCard({
  revision: r,
  event: e,
  canApprove,
}: {
  revision: EventRevision;
  event?: EventRecord;
  canApprove: boolean;
}) {
  const { t, ops, dateTime, showToast, errorText, refresh } = useOps();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  const decide = async (approve: boolean) => {
    if (!approve && !note.trim()) return setError(t("ops.reason.required"));
    setBusy(approve ? "approve" : "reject");
    try {
      const out = await ops.decideEventRevision(r.id, approve, note);
      showToast(
        out.state === "CONFLICT"
          ? t("ops.events.conflicted")
          : out.state === "APPLIED"
            ? t("ops.events.applied")
            : t("ops.updated")
      );
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  return (
    <li className="ops-card" data-testid={`revision-${r.id}`}>
      <div className="ops-card__head">
        <strong>
          {e
            ? t("ops.events.for", { title: e.details.title, date: dateTime(e.details.dateTime) })
            : r.eventId}
        </strong>
        <StatusBadge tone={revisionTone(r.state)} label={t(`revision.${r.state}`)} />
      </div>
      <p className="ops-muted">
        {t("event.baseVersion", { version: r.baseVersion })}
        {e ? ` · ${t("event.version", { version: e.version })}` : ""}
      </p>
      <RevisionImpactList revision={r} />
      {r.note ? <p>{r.note}</p> : null}
      {canApprove ? (
        <form
          className="ops-inline-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            void decide(true);
          }}
        >
          <TextField
            label={t("ops.events.decisionNote")}
            value={note}
            maxLength={280}
            error={error}
            onChange={(ev) => {
              setNote(ev.target.value);
              setError(undefined);
            }}
            data-testid="revision-note"
          />
          <div className="ops-actions">
            <Button
              type="submit"
              loading={busy === "approve"}
              disabled={!!busy}
              data-testid="revision-approve"
            >
              {t("ops.events.approve")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={busy === "reject"}
              disabled={!!busy}
              onClick={() => void decide(false)}
              data-testid="revision-reject"
            >
              {t("ops.events.reject")}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function EventCard({ event: e }: { event: EventRecord }) {
  const { t, ops, money, dateTime, actor } = useOps();
  const { run, busy } = useCommand();
  const next = can(actor, "event.operate")
    ? ADVANCE.filter((s) => EVENT_TRANSITIONS[e.state].includes(s))
    : [];
  return (
    <li className="ops-card" data-testid={`event-${e.id}`}>
      <div className="ops-card__head">
        <strong>{e.details.title}</strong>
        <StatusBadge tone={eventTone(e.state)} label={t(`eventState.${e.state}`)} />
      </div>
      <p className="ops-muted">
        {dateTime(e.details.dateTime)} · {e.details.venue} · {t("event.version", { version: e.version })}
      </p>
      <p>
        {t("event.guests")}: {e.details.guestCount} · {t("event.quote")}: {money(e.quoteTotal.minorUnits)}
      </p>
      <EventMessages event={e} />
      {can(actor, "event.operate") && EVENT_TRANSITIONS[e.state].includes("CANCELLED") ? (
        <CancelEvent event={e} />
      ) : null}
      {next.length ? (
        <div className="ops-actions">
          {next.map((to) => (
            <Button
              key={to}
              variant={to === "COMPLETED" ? "secondary" : "primary"}
              loading={busy === `${e.id}:${to}`}
              disabled={!!busy}
              onClick={() => void run(`${e.id}:${to}`, () => ops.advanceEvent(e.id, to))}
              data-testid={`event-advance-${to}`}
            >
              {t(`ops.events.advance.${to}`)}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/**
 * Cancelling an event cancels every order of it still open, with refunds, and the bookings behind
 * them (ADR-027 rule 1). It needs a reason and a second, explicit confirmation.
 */
function CancelEvent({ event: e }: { event: EventRecord }) {
  const { t, ops, showToast, errorText, refresh } = useOps();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!reason.trim()) return setError(t("ops.reason.required"));
    if (!confirming) return setConfirming(true);
    setBusy(true);
    try {
      await ops.cancelEvent(e.id, reason);
      showToast(t("ops.events.cancelled"));
      refresh();
    } catch (err) {
      setConfirming(false);
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="ops-details" data-testid="event-cancel">
      <summary>{t("ops.events.cancel")}</summary>
      <p className="ops-muted">{t("ops.events.cancelHelp")}</p>
      <form
        className="ops-inline-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <TextField
          label={t("ops.events.cancelReason")}
          value={reason}
          maxLength={280}
          error={error}
          onChange={(ev) => {
            setReason(ev.target.value);
            setError(undefined);
            setConfirming(false);
          }}
          data-testid="event-cancel-reason"
        />
        {confirming ? (
          <p className="ops-warning" role="alert" data-testid="event-cancel-warning">
            {t("ops.events.cancelConfirm", { count: e.orderIds.length })}
          </p>
        ) : null}
        <Button type="submit" variant="destructive" loading={busy} data-testid="event-cancel-submit">
          {confirming ? t("ops.events.cancelYes") : t("ops.events.cancel")}
        </Button>
      </form>
    </details>
  );
}

/** The team side of the organizer chat (SCR-CW-033). Replies need event.operate; reading needs event.read. */
function EventMessages({ event: e }: { event: EventRecord }) {
  const { t, ops, actor, dateTime, showToast, errorText } = useOps();
  const q = useOpsQuery((o) => o.listEventMessages(e.id));
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const closed = e.state === "COMPLETED" || e.state === "CANCELLED";
  const canReply = can(actor, "event.operate") && !closed;

  const send = async () => {
    if (!text.trim()) return setError(t("form.required"));
    setBusy(true);
    try {
      const m = await ops.postEventMessage(e.id, text);
      q.setData([...(q.data ?? []), m]);
      setText("");
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const count = q.data?.length ?? 0;
  return (
    <details className="ops-details" data-testid="event-messages">
      <summary>{t("ops.events.messages", { count })}</summary>
      {q.error ? (
        <p className="ops-warning" role="alert">
          {errorText(q.error)}
        </p>
      ) : count ? (
        <ol className="ops-lines" aria-live="polite">
          {q.data!.map((m) => (
            <li key={m.id} data-testid={`event-msg-${m.author}`}>
              <strong>{t(`ops.events.author.${m.author}`)}</strong> · {dateTime(m.at)}: {m.body}
            </li>
          ))}
        </ol>
      ) : (
        <p className="ops-muted">{t("event.chatEmpty")}</p>
      )}
      {canReply ? (
        <form
          className="ops-inline-form"
          onSubmit={(ev) => {
            ev.preventDefault();
            void send();
          }}
        >
          <TextField
            label={t("ops.events.reply")}
            value={text}
            maxLength={1000}
            error={error}
            onChange={(ev) => {
              setText(ev.target.value);
              setError(undefined);
            }}
            data-testid="event-reply"
          />
          <Button type="submit" loading={busy} data-testid="event-reply-send">
            {t("event.chatSend")}
          </Button>
        </form>
      ) : closed ? (
        <p className="ops-muted">{t("event.chatClosed")}</p>
      ) : null}
    </details>
  );
}
