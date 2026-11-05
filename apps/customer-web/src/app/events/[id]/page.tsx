"use client";

import type { EventRecord, EventRevision } from "@bp/contracts";
import { type MessageKey } from "@bp/i18n";
import { Button, LoadingSkeleton, StatusBadge, TextField } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useId, useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { isoToLocalInput, localInputToIso } from "@/lib/time";
import { useAsync } from "@/lib/use-async";
import { EventChat, EventTimeline } from "./extras";

const revisionTone = (s: EventRevision["state"]) =>
  s === "APPLIED" || s === "APPROVED"
    ? ("success" as const)
    : s === "REJECTED" || s === "CONFLICT"
      ? ("danger" as const)
      : s === "WITHDRAWN"
        ? ("neutral" as const)
        : ("info" as const);

const eventTone = (s: EventRecord["state"]) =>
  s === "COMPLETED"
    ? ("success" as const)
    : s === "CANCELLED" || s === "ON_HOLD"
      ? ("warning" as const)
      : ("info" as const);

const OPEN_FOR_CHANGES: EventRecord["state"][] = ["CONFIRMED", "PREPARING", "LIVE", "ON_HOLD"];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** SCR-CW-027..032: event workspace. Details, checklist, and changes reviewed by the events team. */
export default function EventWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, money, dateTime, errorText, showToast, live } = useApp();
  const event = useAsync(() => api.getEvent(id), [api, id, live]);
  const revisions = useAsync(() => api.listEventRevisions(id), [api, id, live]);
  const [busy, setBusy] = useState<string | null>(null);
  // Ticks show immediately; a failed save reverts to the server's value.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});

  const e = event.data;
  if (event.loading && !e) return <LoadingSkeleton label={t("common.loading")} lines={8} />;
  if (event.error || !e) return <ErrorState message={errorText(event.error)} onRetry={event.reload} />;

  const act = async (name: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(name);
    try {
      await fn();
      if (done) showToast(done);
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(null);
      event.reload();
      revisions.reload();
    }
  };

  return (
    <article className="stack" data-testid="event-workspace">
      <p>
        <Link href="/events">{t("event.yours")}</Link>
      </p>
      <div className="panel__head">
        <h1>{e.details.title}</h1>
        <StatusBadge tone={eventTone(e.state)} label={t(`eventState.${e.state}`)} />
      </div>
      <p className="muted" data-testid="event-version">
        {t("event.version", { version: e.version })}
      </p>
      <nav className="row-links" aria-label={t("event.sections")}>
        <a href="#ev-tasks">{t("event.tasks")}</a>
        <a href="#ev-revs">{t("event.revisions")}</a>
        <a href="#ev-timeline">{t("event.timeline")}</a>
        <a href="#ev-chat">{t("event.chat")}</a>
        <Link href={`/events/${e.id}/documents`} data-testid="event-documents-link">
          {t("event.documents")}
        </Link>
      </nav>

      <section className="panel" aria-labelledby="ev-details">
        <h2 id="ev-details">{t("event.workspace")}</h2>
        <dl className="facts">
          <div>
            <dt>{t("event.when")}</dt>
            <dd>{dateTime(e.details.dateTime)}</dd>
          </div>
          <div>
            <dt>{t("event.guests")}</dt>
            <dd data-testid="event-guests">{e.details.guestCount}</dd>
          </div>
          <div>
            <dt>{t("event.duration")}</dt>
            <dd>{t("event.durationHours", { hours: e.details.durationHours })}</dd>
          </div>
          <div>
            <dt>{t("event.venue")}</dt>
            <dd>{e.details.venue}</dd>
          </div>
          <div>
            <dt>{t("event.quote")}</dt>
            <dd data-testid="event-quote">{money(e.quoteTotal.minorUnits)}</dd>
          </div>
        </dl>
      </section>

      <section className="panel" aria-labelledby="ev-tasks">
        <h2 id="ev-tasks">{t("event.tasks")}</h2>
        <ul className="task-list" data-testid="event-tasks">
          {e.tasks.map((task) => (
            <li key={task.id}>
              <label>
                <input
                  type="checkbox"
                  checked={ticked[task.id] ?? task.done}
                  disabled={!!busy}
                  onChange={(ev) => {
                    const done = ev.target.checked;
                    setTicked((m) => ({ ...m, [task.id]: done }));
                    void act(`task:${task.id}`, () =>
                      api.setEventTask(e.id, task.id, done).catch((err: unknown) => {
                        setTicked(({ [task.id]: _, ...m }) => m);
                        throw err;
                      })
                    );
                  }}
                  data-testid="event-task"
                />
                <span>{t(task.key as MessageKey)}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel" aria-labelledby="ev-revs">
        <h2 id="ev-revs">{t("event.revisions")}</h2>
        {revisions.loading && !revisions.data ? (
          <LoadingSkeleton label={t("common.loading")} lines={2} />
        ) : revisions.error ? (
          <ErrorState message={errorText(revisions.error)} onRetry={revisions.reload} />
        ) : !revisions.data?.length ? (
          <p className="muted" data-testid="revisions-empty">
            {t("event.revisionsEmpty")}
          </p>
        ) : (
          <ul className="card-list" data-testid="revision-list">
            {revisions.data.map((r) => (
              <li key={r.id} className="panel" data-testid="revision" data-state={r.state}>
                <div className="panel__head">
                  <strong>{dateTime(r.createdAt)}</strong>
                  <StatusBadge tone={revisionTone(r.state)} label={t(`revision.${r.state}`)} />
                </div>
                <p className="muted">
                  {r.appliedVersion
                    ? t("event.appliedAs", { version: r.appliedVersion })
                    : t("event.baseVersion", { version: r.baseVersion })}
                </p>
                <ul className="why" data-testid="revision-impact">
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
                {r.note ? <p>{r.note}</p> : null}
                {r.decisionNote ? (
                  <p className="muted">{t("event.decisionNote", { note: r.decisionNote })}</p>
                ) : null}
                {r.state === "CONFLICT" ? <p className="notice">{t("event.conflictHelp")}</p> : null}
                <div className="actions">
                  {r.state === "REVIEWING" ? (
                    <Button
                      variant="secondary"
                      loading={busy === `w:${r.id}`}
                      disabled={!!busy}
                      onClick={() => void act(`w:${r.id}`, () => api.withdrawEventRevision(r.id))}
                      data-testid="revision-withdraw"
                    >
                      {t("event.withdraw")}
                    </Button>
                  ) : null}
                  {r.state === "CONFLICT" && !revisions.data!.some((x) => x.rebasedFrom === r.id) ? (
                    <Button
                      loading={busy === `r:${r.id}`}
                      disabled={!!busy}
                      onClick={() =>
                        void act(`r:${r.id}`, () => api.rebaseEventRevision(r.id), t("event.changeSent"))
                      }
                      data-testid="revision-rebase"
                    >
                      {t("event.rebase")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {OPEN_FOR_CHANGES.includes(e.state) ? (
        <ProposeChange key={e.version} event={e} onSent={() => (event.reload(), revisions.reload())} />
      ) : null}

      <EventTimeline event={e} stamp={revisions.data?.map((r) => r.state).join() ?? ""} />
      <EventChat event={e} />
    </article>
  );
}

function ProposeChange({ event: e, onSent }: { event: EventRecord; onSent: () => void }) {
  const { api, t, errorText, showToast } = useApp();
  const [guests, setGuests] = useState(String(e.details.guestCount));
  const [hours, setHours] = useState(String(e.details.durationHours));
  const [when, setWhen] = useState(isoToLocalInput(e.details.dateTime));
  const [venue, setVenue] = useState(e.details.venue);
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(e.details.items.map((i) => [i.referenceId, String(i.quantity)]))
  );
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const title = (id: string) => catalog.data?.find((c) => c.id === id)?.title ?? "…";
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const noteId = useId();

  const submit = async () => {
    const next: Record<string, string> = {};
    const g = Number(guests);
    const h = Number(hours);
    const dt = localInputToIso(when);
    if (!Number.isInteger(g) || g < 1 || g > 500) next.guests = t("form.required");
    if (!Number.isInteger(h) || h < 1 || h > 12) next.hours = t("form.required");
    if (!dt) next.when = t("form.required");
    if (!venue.trim()) next.venue = t("form.required");
    const items = e.details.items
      .map((i) => ({ ...i, quantity: Number(qty[i.referenceId]) }))
      .filter((i) => i.quantity !== 0);
    for (const i of e.details.items) {
      const n = Number(qty[i.referenceId]);
      if (!Number.isInteger(n) || n < 0 || n > 99) next[`qty:${i.referenceId}`] = t("event.qtyInvalid");
    }
    if (!items.length) next.form = t("event.keepOneItem");
    const details = {
      ...e.details,
      items,
      guestCount: g,
      durationHours: h,
      dateTime: dt ?? "",
      venue: venue.trim(),
    };
    if (!Object.keys(next).length && JSON.stringify(details) === JSON.stringify(e.details))
      next.form = t("event.nothingChanged");
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await api.proposeEventRevision(e.id, { baseVersion: e.version, details, note });
      showToast(t("event.changeSent"));
      setNote("");
      onSent();
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="ev-propose">
      <h2 id="ev-propose">{t("event.propose")}</h2>
      <p className="notice">{t("event.proposeIntro")}</p>
      <form
        className="stack"
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
        data-testid="revision-form"
      >
        <div className="form-row">
          <TextField
            type="number"
            inputMode="numeric"
            min={1}
            max={500}
            label={t("event.guests")}
            value={guests}
            error={errors.guests}
            onChange={(ev) => setGuests(ev.target.value)}
            data-testid="rev-guests"
          />
          <TextField
            type="number"
            inputMode="numeric"
            min={1}
            max={12}
            label={t("event.duration")}
            value={hours}
            error={errors.hours}
            onChange={(ev) => setHours(ev.target.value)}
            data-testid="rev-hours"
          />
          <TextField
            type="datetime-local"
            label={t("event.when")}
            value={when}
            error={errors.when}
            onChange={(ev) => setWhen(ev.target.value)}
            data-testid="rev-when"
          />
        </div>
        <TextField
          label={t("event.venue")}
          value={venue}
          maxLength={120}
          error={errors.venue}
          onChange={(ev) => setVenue(ev.target.value)}
          data-testid="rev-venue"
        />
        <fieldset className="choice-list" data-testid="rev-items">
          <legend>{t("event.items")}</legend>
          <p className="notice">{t("event.itemsHelp")}</p>
          <div className="form-row">
            {e.details.items.map((i) => (
              <TextField
                key={i.referenceId}
                type="number"
                inputMode="numeric"
                min={0}
                max={99}
                label={title(i.referenceId)}
                value={qty[i.referenceId] ?? ""}
                error={errors[`qty:${i.referenceId}`]}
                onChange={(ev) => setQty({ ...qty, [i.referenceId]: ev.target.value })}
                data-testid={`rev-qty-${i.referenceId}`}
              />
            ))}
          </div>
        </fieldset>
        <div className="bp-field">
          <label className="bp-field__label" htmlFor={noteId}>
            {t("event.note")}
          </label>
          <textarea
            id={noteId}
            className="bp-field__input"
            rows={2}
            maxLength={280}
            value={note}
            onChange={(ev) => setNote(ev.target.value)}
            data-testid="rev-note"
          />
        </div>
        {errors.form ? (
          <p className="form-error" role="alert" data-testid="rev-error">
            {errors.form}
          </p>
        ) : null}
        <Button type="submit" loading={busy} data-testid="rev-submit">
          {t("event.submitChange")}
        </Button>
      </form>
    </section>
  );
}
