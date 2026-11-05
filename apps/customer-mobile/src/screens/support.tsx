import { Button, EmptyState, LoadingSkeleton, StatusBadge, TextField } from "@bp/ui-mobile";
import { useState } from "react";
import { Text } from "react-native";
import { useApp, useAsync } from "../state";
import { ticketMessageText, ticketTone } from "../ticket-text";
import {
  Bubble,
  CardLink,
  ErrorState,
  H1,
  H2,
  Notice,
  P,
  Panel,
  Radio,
  Row,
  Screen,
  s,
  useProviders,
} from "../ui";

/** CM-032 help center: Panther AI triages; money and goods decisions go to a person. */
export function SupportScreen({ orderId: initialOrder }: { orderId?: string }) {
  const { api, t, money, dateTime, errorText, showToast, live, navigate } = useApp();
  const providerName = useProviders();
  const tickets = useAsync(() => api.listTickets(), [api, live]);
  const orders = useAsync(() => api.listOrders(), [api, live]);
  const [orderId, setOrderId] = useState(initialOrder ?? "");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!message.trim()) return setError(t("form.required"));
    setBusy(true);
    try {
      const tk = await api.openTicket({ orderId: orderId || null, message });
      setMessage("");
      navigate({ name: "ticket", id: tk.id });
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="support">
      <H1>{t("support.title")}</H1>
      <P>{t("support.intro")}</P>
      <Panel>
        <H2>{t("support.new")}</H2>
        <Text style={s.p}>{t("support.order")}</Text>
        <Radio
          label={t("support.orderNone")}
          checked={!orderId}
          onPress={() => setOrderId("")}
          testID="support-order-none"
        />
        {(orders.data ?? []).slice(0, 5).map((o) => (
          <Radio
            key={o.id}
            label={`${providerName(o.providerId)} · ${dateTime(o.createdAt)} · ${t(`status.${o.state}`)}`}
            checked={orderId === o.id}
            onPress={() => setOrderId(o.id)}
            testID={`support-order-${o.id}`}
          />
        ))}
        <TextField
          label={t("support.message")}
          hint={t("support.messageHint")}
          value={message}
          error={error}
          multiline
          maxLength={1000}
          onChangeText={(v) => {
            setMessage(v);
            setError(undefined);
          }}
          testID="support-message"
        />
        <Button
          label={t("support.submit")}
          loading={busy}
          loadingLabel={t("common.loading")}
          onPress={() => void submit()}
          testID="support-submit"
        />
      </Panel>

      <H2>{t("support.listTitle")}</H2>
      {tickets.loading && !tickets.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={3} />
      ) : tickets.error ? (
        <ErrorState message={errorText(tickets.error)} onRetry={tickets.reload} />
      ) : !tickets.data?.length ? (
        <EmptyState title={t("support.empty")} body={t("support.emptyBody")} />
      ) : (
        tickets.data.map((tk) => (
          <CardLink key={tk.id} onPress={() => navigate({ name: "ticket", id: tk.id })} testID="ticket-card">
            <Text style={s.cardTitle}>{t("support.requestOn", { date: dateTime(tk.createdAt) })}</Text>
            <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
            <Notice>{ticketMessageText(tk.messages.at(-1)!, t, money)}</Notice>
          </CardLink>
        ))
      )}
    </Screen>
  );
}

/** One help request. The AI can share status; credits and re-deliveries come from a person. */
export function TicketScreen({ id }: { id: string }) {
  const { api, t, money, dateTime, errorText, showToast, live, navigate } = useApp();
  const ticket = useAsync(() => api.getTicket(id), [api, id, live]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);

  const tk = ticket.data;
  if (ticket.loading && !tk) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (ticket.error || !tk) return <ErrorState message={errorText(ticket.error)} onRetry={ticket.reload} />;
  const resolved = tk.state === "RESOLVED";

  const act = async (name: string, fn: () => Promise<typeof tk>, needsText = false) => {
    if (needsText && !message.trim()) return setError(t("form.required"));
    setBusy(name);
    try {
      ticket.setData(await fn());
      setMessage("");
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen testID="ticket-detail">
      <H1>{t("support.requestOn", { date: dateTime(tk.createdAt) })}</H1>
      <Row>
        <StatusBadge tone={ticketTone(tk.state)} label={t(`ticket.${tk.state}`)} />
        <Notice>{t(`ticket.cat.${tk.category}`)}</Notice>
      </Row>
      {tk.orderId ? (
        <Button
          variant="tertiary"
          label={t("support.order")}
          onPress={() => navigate({ name: "order", id: tk.orderId! })}
        />
      ) : null}
      {tk.messages.map((m) => (
        <Bubble
          key={m.id}
          mine={m.author === "CUSTOMER"}
          meta={`${t(`support.author.${m.author}`)} · ${dateTime(m.at)}`}
          testID={`msg-${m.author}`}
        >
          {ticketMessageText(m, t, money)}
        </Bubble>
      ))}
      {tk.resolution ? (
        <Panel tone="success" testID="ticket-resolution">
          <H2>{t("support.resolution")}</H2>
          <P>
            {t(`support.resolved.${tk.resolution.action}`, {
              amount: tk.resolution.amount ? money(tk.resolution.amount.minorUnits) : "",
            })}
          </P>
          {tk.resolution.note ? <Notice>{tk.resolution.note}</Notice> : null}
        </Panel>
      ) : null}
      {tk.state === "CLOSED" ? (
        <Notice>{t("support.closedNote")}</Notice>
      ) : (
        <Panel>
          <H2>{resolved ? t("support.reopen") : t("support.reply")}</H2>
          {resolved ? <Notice>{t("support.resolvedNote")}</Notice> : null}
          <TextField
            label={t("support.message")}
            value={message}
            error={error}
            multiline
            maxLength={1000}
            onChangeText={(v) => {
              setMessage(v);
              setError(undefined);
            }}
            testID="ticket-message"
          />
          <Row>
            <Button
              label={resolved ? t("support.reopenSend") : t("support.send")}
              loading={busy === "send"}
              loadingLabel={t("common.loading")}
              disabled={!!busy}
              onPress={() =>
                void act(
                  "send",
                  () => (resolved ? api.reopenTicket(tk.id, message) : api.replyTicket(tk.id, message)),
                  true
                )
              }
              testID="ticket-send"
            />
            {tk.state === "TRIAGED" ? (
              <Button
                variant="secondary"
                label={t("support.solved")}
                disabled={!!busy}
                onPress={() => void act("solved", () => api.markTicketSolved(tk.id))}
                testID="ticket-solved"
              />
            ) : null}
            {resolved ? (
              <Button
                variant="secondary"
                label={t("support.close")}
                disabled={!!busy}
                onPress={() => void act("close", () => api.closeTicket(tk.id))}
                testID="ticket-close"
              />
            ) : null}
          </Row>
        </Panel>
      )}
    </Screen>
  );
}
