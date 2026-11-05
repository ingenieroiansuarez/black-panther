import type { EventRecord, EventRevision } from "@bp/contracts";
import { isoToLocalInput, localInputToIso } from "@bp/domain";
import type { MessageKey } from "@bp/i18n";
import { Button, LoadingSkeleton, StatusBadge, TextField } from "@bp/ui-mobile";
import { useState } from "react";
import { Text, View } from "react-native";
import { useApp, useAsync } from "../state";
import { Bubble, CardLink, Checkbox, ErrorState, H1, H2, Notice, P, Panel, Row, Screen, s } from "../ui";

const revisionTone = (st: EventRevision["state"]) =>
  st === "APPLIED" || st === "APPROVED"
    ? ("success" as const)
    : st === "REJECTED" || st === "CONFLICT"
      ? ("danger" as const)
      : st === "WITHDRAWN"
        ? ("neutral" as const)
        : ("info" as const);

const OPEN_FOR_CHANGES: EventRecord["state"][] = ["CONFIRMED", "PREPARING", "LIVE", "ON_HOLD"];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** "Your events" on the Events tab: booked events open their workspace. */
export function MyEvents() {
  const { api, t, dateTime, errorText, live, navigate } = useApp();
  const mine = useAsync(() => api.listEvents(), [api, live]);
  if (mine.error) return <ErrorState message={errorText(mine.error)} onRetry={mine.reload} />;
  if (!mine.data?.length) return null;
  return (
    <View style={{ gap: 12 }} testID="my-events">
      <H2>{t("event.yours")}</H2>
      {mine.data.map((e) => (
        <CardLink key={e.id} onPress={() => navigate({ name: "workspace", id: e.id })} testID="my-event">
          <Text style={s.cardTitle}>{e.details.title}</Text>
          <StatusBadge tone="info" label={t(`eventState.${e.state}`)} />
          <Notice>
            {dateTime(e.details.dateTime)} · {t("event.version", { version: e.version })}
          </Notice>
        </CardLink>
      ))}
    </View>
  );
}

/** CM-028..031: event workspace with checklist, changes reviewed by the events team, timeline and chat. */
export function WorkspaceScreen({ id }: { id: string }) {
  const { api, t, money, dateTime, errorText, showToast, live } = useApp();
  const event = useAsync(() => api.getEvent(id), [api, id, live]);
  const revisions = useAsync(() => api.listEventRevisions(id), [api, id, live]);
  const [busy, setBusy] = useState<string | null>(null);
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
    <Screen testID="event-workspace">
      <H1>{e.details.title}</H1>
      <Row>
        <StatusBadge tone="info" label={t(`eventState.${e.state}`)} />
        <Text style={s.notice} testID="event-version">
          {t("event.version", { version: e.version })}
        </Text>
      </Row>
      <Panel>
        <H2>{t("event.workspace")}</H2>
        <P>
          {t("event.when")}: {dateTime(e.details.dateTime)}
        </P>
        <Row>
          <P>{t("event.guests")}:</P>
          <P testID="event-guests">{e.details.guestCount}</P>
        </Row>
        <P>
          {t("event.duration")}: {t("event.durationHours", { hours: e.details.durationHours })}
        </P>
        <P>
          {t("event.venue")}: {e.details.venue}
        </P>
        <P testID="event-quote">
          {t("event.quote")}: {money(e.quoteTotal.minorUnits)}
        </P>
      </Panel>

      <Panel>
        <H2>{t("event.tasks")}</H2>
        {e.tasks.map((task) => {
          const done = ticked[task.id] ?? task.done;
          return (
            <Row key={task.id}>
              <Checkbox
                label={t(task.key as MessageKey)}
                checked={done}
                onPress={() => {
                  if (busy) return;
                  setTicked((m) => ({ ...m, [task.id]: !done }));
                  void act(`task:${task.id}`, () =>
                    api.setEventTask(e.id, task.id, !done).catch((err: unknown) => {
                      setTicked(({ [task.id]: _, ...m }) => m);
                      throw err;
                    })
                  );
                }}
                testID="event-task"
              />
              <P>{t(task.key as MessageKey)}</P>
            </Row>
          );
        })}
      </Panel>

      <H2>{t("event.revisions")}</H2>
      {revisions.loading && !revisions.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={2} />
      ) : revisions.error ? (
        <ErrorState message={errorText(revisions.error)} onRetry={revisions.reload} />
      ) : !revisions.data?.length ? (
        <Notice>{t("event.revisionsEmpty")}</Notice>
      ) : (
        revisions.data.map((r) => (
          <Panel key={r.id} testID={`revision-${r.state}`}>
            <Row>
              <Text style={s.cardTitle}>{dateTime(r.createdAt)}</Text>
              <StatusBadge tone={revisionTone(r.state)} label={t(`revision.${r.state}`)} />
            </Row>
            <Notice>
              {r.appliedVersion
                ? t("event.appliedAs", { version: r.appliedVersion })
                : t("event.baseVersion", { version: r.baseVersion })}
            </Notice>
            <P>
              {t("event.impact", {
                before: money(r.impact.quoteBefore.minorUnits),
                after: money(r.impact.quoteAfter.minorUnits),
              })}
            </P>
            {r.impact.guestDelta ? (
              <P>{t("event.impactGuests", { delta: signed(r.impact.guestDelta) })}</P>
            ) : null}
            {r.impact.durationDelta ? (
              <P>{t("event.impactHours", { delta: signed(r.impact.durationDelta) })}</P>
            ) : null}
            {r.impact.timeChanged ? <P>{t("event.impactTime")}</P> : null}
            {r.impact.venueChanged ? <P>{t("event.impactVenue")}</P> : null}
            {r.impact.itemsChanged ? <P>{t("event.impactItems")}</P> : null}
            {r.note ? <P>{r.note}</P> : null}
            {r.decisionNote ? <Notice>{t("event.decisionNote", { note: r.decisionNote })}</Notice> : null}
            {r.state === "CONFLICT" ? <Notice>{t("event.conflictHelp")}</Notice> : null}
            {r.state === "REVIEWING" ? (
              <Button
                variant="secondary"
                label={t("event.withdraw")}
                disabled={!!busy}
                onPress={() => void act(`w:${r.id}`, () => api.withdrawEventRevision(r.id))}
                testID="revision-withdraw"
              />
            ) : null}
            {r.state === "CONFLICT" && !revisions.data!.some((x) => x.rebasedFrom === r.id) ? (
              <Button
                label={t("event.rebase")}
                disabled={!!busy}
                onPress={() =>
                  void act(`r:${r.id}`, () => api.rebaseEventRevision(r.id), t("event.changeSent"))
                }
                testID="revision-rebase"
              />
            ) : null}
          </Panel>
        ))
      )}

      {OPEN_FOR_CHANGES.includes(e.state) ? (
        <ProposeChange key={e.version} event={e} onSent={() => (event.reload(), revisions.reload())} />
      ) : null}
      <Timeline event={e} stamp={revisions.data?.map((r) => r.state).join() ?? ""} />
      <Chat event={e} />
    </Screen>
  );
}

function ProposeChange({ event: e, onSent }: { event: EventRecord; onSent: () => void }) {
  const { api, t, errorText, showToast } = useApp();
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const title = (id: string) => catalog.data?.find((c) => c.id === id)?.title ?? "…";
  const [guests, setGuests] = useState(String(e.details.guestCount));
  const [hours, setHours] = useState(String(e.details.durationHours));
  const [when, setWhen] = useState(isoToLocalInput(e.details.dateTime).replace("T", " "));
  const [venue, setVenue] = useState(e.details.venue);
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(e.details.items.map((i) => [i.referenceId, String(i.quantity)]))
  );
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const next: Record<string, string> = {};
    const g = Number(guests);
    const h = Number(hours);
    const dt = localInputToIso(when.trim().replace(" ", "T"));
    if (!Number.isInteger(g) || g < 1 || g > 500) next.guests = t("form.required");
    if (!Number.isInteger(h) || h < 1 || h > 12) next.hours = t("form.required");
    if (!dt) next.when = t("form.required");
    if (!venue.trim()) next.venue = t("form.required");
    for (const i of e.details.items) {
      const n = Number(qty[i.referenceId]);
      if (!Number.isInteger(n) || n < 0 || n > 99) next[`qty:${i.referenceId}`] = t("event.qtyInvalid");
    }
    const items = e.details.items
      .map((i) => ({ ...i, quantity: Number(qty[i.referenceId]) }))
      .filter((i) => i.quantity !== 0);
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
    <Panel testID="revision-form">
      <H2>{t("event.propose")}</H2>
      <Notice>{t("event.proposeIntro")}</Notice>
      <TextField
        label={t("event.guests")}
        keyboardType="number-pad"
        value={guests}
        error={errors.guests}
        onChangeText={setGuests}
        testID="rev-guests"
      />
      <TextField
        label={t("event.duration")}
        keyboardType="number-pad"
        value={hours}
        error={errors.hours}
        onChangeText={setHours}
        testID="rev-hours"
      />
      <TextField
        label={t("event.when")}
        hint={t("mobile.dateFormat")}
        value={when}
        error={errors.when}
        autoCapitalize="none"
        onChangeText={setWhen}
        testID="rev-when"
      />
      <TextField
        label={t("event.venue")}
        value={venue}
        maxLength={120}
        error={errors.venue}
        onChangeText={setVenue}
        testID="rev-venue"
      />
      <H2>{t("event.items")}</H2>
      <Notice>{t("event.itemsHelp")}</Notice>
      {e.details.items.map((i) => (
        <TextField
          key={i.referenceId}
          label={title(i.referenceId)}
          keyboardType="number-pad"
          value={qty[i.referenceId] ?? ""}
          error={errors[`qty:${i.referenceId}`]}
          onChangeText={(v) => setQty({ ...qty, [i.referenceId]: v })}
          testID={`rev-qty-${i.referenceId}`}
        />
      ))}
      <TextField
        label={t("event.note")}
        value={note}
        maxLength={280}
        multiline
        onChangeText={setNote}
        testID="rev-note"
      />
      {errors.form ? (
        <Panel tone="danger" alert>
          <P testID="rev-error">{errors.form}</P>
        </Panel>
      ) : null}
      <Button
        label={t("event.submitChange")}
        loading={busy}
        loadingLabel={t("common.loading")}
        onPress={() => void submit()}
        testID="rev-submit"
      />
    </Panel>
  );
}

/** `stamp` changes with the event's revisions, so the timeline refreshes after this screen's own actions. */
function Timeline({ event: e, stamp }: { event: EventRecord; stamp: string }) {
  const { api, t, dateTime, errorText, live } = useApp();
  const tl = useAsync(() => api.getEventTimeline(e.id), [api, e.id, e.version, stamp, live]);
  return (
    <Panel testID="event-timeline">
      <H2>{t("event.timeline")}</H2>
      {tl.loading && !tl.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={3} />
      ) : tl.error ? (
        <ErrorState message={errorText(tl.error)} onRetry={tl.reload} />
      ) : (
        (tl.data ?? []).map((x) => (
          <View key={x.sequence}>
            <Text style={[s.p, { fontWeight: "700" }]}>{t(`timeline.${x.type}` as MessageKey)}</Text>
            <Notice>
              {t(`timeline.by.${x.by}`)} · {dateTime(x.at)}
            </Notice>
          </View>
        ))
      )}
    </Panel>
  );
}

function Chat({ event: e }: { event: EventRecord }) {
  const { api, t, dateTime, errorText, showToast, live } = useApp();
  const msgs = useAsync(() => api.listEventMessages(e.id), [api, e.id, live]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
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
    <Panel testID="event-chat">
      <H2>{t("event.chat")}</H2>
      <Notice>{t("event.chatIntro")}</Notice>
      {msgs.loading && !msgs.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={2} />
      ) : msgs.error ? (
        <ErrorState message={errorText(msgs.error)} onRetry={msgs.reload} />
      ) : !msgs.data?.length ? (
        <Notice>{t("event.chatEmpty")}</Notice>
      ) : (
        msgs.data.map((m) => (
          <Bubble
            key={m.id}
            mine={m.author === "ORGANIZER"}
            meta={`${t(`event.chatAuthor.${m.author}`)} · ${dateTime(m.at)}`}
            testID={`chat-${m.author}`}
          >
            {m.body}
          </Bubble>
        ))
      )}
      {closed ? (
        <Notice>{t("event.chatClosed")}</Notice>
      ) : (
        <>
          <TextField
            label={t("event.chatMessage")}
            value={text}
            error={error}
            multiline
            maxLength={1000}
            onChangeText={(v) => {
              setText(v);
              setError(undefined);
            }}
            testID="chat-input"
          />
          <Button
            label={t("event.chatSend")}
            loading={busy}
            loadingLabel={t("common.loading")}
            onPress={() => void send()}
            testID="chat-send"
          />
        </>
      )}
    </Panel>
  );
}
