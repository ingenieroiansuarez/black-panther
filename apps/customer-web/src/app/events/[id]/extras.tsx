"use client";

import type { EventRecord } from "@bp/contracts";
import type { MessageKey } from "@bp/i18n";
import { Button, LoadingSkeleton } from "@bp/ui-web";
import { useId, useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-028: the event's history across its revisions and partner orders, from the shared journal. */
export function EventTimeline({ event: e, stamp = "" }: { event: EventRecord; stamp?: string }) {
  const { api, t, dateTime, errorText, live } = useApp();
  // `stamp` changes with the event's revisions, so this page's own actions refresh the timeline.
  const tl = useAsync(() => api.getEventTimeline(e.id), [api, e.id, e.version, stamp, live]);
  return (
    <section className="panel" aria-labelledby="ev-timeline">
      <h2 id="ev-timeline">{t("event.timeline")}</h2>
      {tl.loading && !tl.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={3} />
      ) : tl.error ? (
        <ErrorState message={errorText(tl.error)} onRetry={tl.reload} />
      ) : (
        <ol className="history" data-testid="event-timeline">
          {(tl.data ?? []).map((x) => (
            <li key={x.sequence}>
              <strong>{t(`timeline.${x.type}` as MessageKey)}</strong>
              <span className="muted">
                {" "}
                · {t(`timeline.by.${x.by}`)} · {dateTime(x.at)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** SCR-CW-033: organizer and events team chat. Closed once the event ends. */
export function EventChat({ event: e }: { event: EventRecord }) {
  const { api, t, dateTime, errorText, showToast, live } = useApp();
  const msgs = useAsync(() => api.listEventMessages(e.id), [api, e.id, live]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const ids = { msg: useId(), err: useId() };
  const closed = e.state === "COMPLETED" || e.state === "CANCELLED";

  const send = async () => {
    if (!text.trim()) return setError(t("form.required"));
    setBusy(true);
    try {
      const m = await api.postEventMessage(e.id, text);
      msgs.setData([...(msgs.data ?? []), m]);
      setText("");
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="ev-chat">
      <h2 id="ev-chat">{t("event.chat")}</h2>
      <p className="notice">{t("event.chatIntro")}</p>
      {msgs.loading && !msgs.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={2} />
      ) : msgs.error ? (
        <ErrorState message={errorText(msgs.error)} onRetry={msgs.reload} />
      ) : !msgs.data?.length ? (
        <p className="muted" data-testid="chat-empty">
          {t("event.chatEmpty")}
        </p>
      ) : (
        <ol className="thread" aria-live="polite" data-testid="event-chat">
          {msgs.data.map((m) => (
            <li
              key={m.id}
              className={`thread__msg thread__msg--${m.author === "ORGANIZER" ? "CUSTOMER" : "AGENT"}`}
              data-testid={`chat-${m.author}`}
            >
              <span className="thread__meta">
                {t(`event.chatAuthor.${m.author}`)} · {dateTime(m.at)}
              </span>
              {m.body}
            </li>
          ))}
        </ol>
      )}
      {closed ? (
        <p className="notice">{t("event.chatClosed")}</p>
      ) : (
        <form
          className="stack"
          onSubmit={(ev) => {
            ev.preventDefault();
            void send();
          }}
        >
          <div className={`bp-field${error ? " bp-field--invalid" : ""}`}>
            <label className="bp-field__label" htmlFor={ids.msg}>
              {t("event.chatMessage")}
            </label>
            <textarea
              id={ids.msg}
              className="bp-field__input"
              rows={2}
              maxLength={1000}
              value={text}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? ids.err : undefined}
              onChange={(ev) => {
                setText(ev.target.value);
                setError(undefined);
              }}
              data-testid="chat-input"
            />
            {error ? (
              <p id={ids.err} className="bp-field__error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <Button type="submit" loading={busy} data-testid="chat-send">
            {t("event.chatSend")}
          </Button>
        </form>
      )}
    </section>
  );
}
