import type { Order, Substitution } from "@bp/contracts";
import { canRequestCancel, isTerminal, ORDER_PROGRESS } from "@bp/domain";
import type { MessageKey } from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, StatusBadge, theme } from "@bp/ui-mobile";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useApp, useAsync } from "../state";
import { ErrorState, H1, H2, Notice, P, Panel, Row, Screen, orderTone, s, useProviders } from "../ui";

export function OrdersScreen() {
  const { api, t, money, dateTime, errorText, navigate, reset, live } = useApp();
  const providerName = useProviders();
  const { data, error, loading, reload } = useAsync(() => api.listOrders(), [api, live]);
  if (loading && !data) return <LoadingSkeleton label={t("common.loading")} lines={5} />;
  if (error) return <ErrorState message={errorText(error)} onRetry={reload} />;
  if (!data?.length) {
    return (
      <Screen testID="orders-empty">
        <EmptyState
          title={t("orders.empty.title")}
          body={t("orders.empty.body")}
          action={
            <Button
              label={t("cart.empty.action")}
              onPress={() => reset({ name: "catalog", kind: "delivery" })}
            />
          }
        />
      </Screen>
    );
  }
  return (
    <Screen testID="orders">
      <H1>{t("orders.title")}</H1>
      {data.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          onPress={() => navigate({ name: "order", id: o.id })}
          style={s.card}
          testID="order-card"
        >
          <Text style={s.cardTitle}>{providerName(o.providerId)}</Text>
          <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />
          <Notice>
            {t("orders.placedAt", { date: dateTime(o.createdAt) })} ·{" "}
            {t("orders.items", { count: o.lines.reduce((n, l) => n + l.quantity, 0) })}
          </Notice>
          <Text style={s.p}>{money(o.total.minorUnits)}</Text>
        </Pressable>
      ))}
    </Screen>
  );
}

export function OrderScreen({ id }: { id: string }) {
  const { api, t, money, dateTime, errorText, showToast, live, navigate, sharedUrl } = useApp();
  const providerName = useProviders();
  const order = useAsync(() => api.getOrder(id), [api, id, live]);
  const subs = useAsync(() => api.listSubstitutions(), [api, live]);
  const tracking = useAsync(() => api.getOrderTracking(id), [api, id, live]);
  const addresses = useAsync(() => api.listAddresses(), [api]);
  const [busy, setBusy] = useState(false);
  const o = order.data;
  if (order.loading && !o) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (order.error || !o) return <ErrorState message={errorText(order.error)} onRetry={order.reload} />;

  const reached = new Map(o.history.map((h) => [h.state, h.at]));
  const steps = ORDER_PROGRESS.includes(o.state)
    ? ORDER_PROGRESS
    : [...ORDER_PROGRESS.filter((st) => reached.has(st)), o.state];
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
    <Screen testID="order-detail">
      <H1>{providerName(o.providerId)}</H1>
      <View testID="order-state">
        <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />
      </View>
      <Substitutions
        order={o}
        subs={subs.data ?? []}
        onChanged={() => {
          subs.reload();
          order.reload();
        }}
      />
      {tracking.data?.deliveryState ? (
        <Panel testID="tracking">
          <H2>{t("tracking.title")}</H2>
          <P testID="tracking-state">{t(`delivery.${tracking.data.deliveryState}`)}</P>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={t("tracking.progress")}
            accessibilityValue={{ min: 0, max: 100, now: Math.round(tracking.data.progress * 100) }}
            style={{ height: 8, borderRadius: 4, backgroundColor: theme.color.bg.raised }}
          >
            <View
              style={{
                height: 8,
                borderRadius: 4,
                width: `${Math.round(tracking.data.progress * 100)}%`,
                backgroundColor: theme.color.brand.pink,
              }}
            />
          </View>
          <Notice>
            {tracking.data.driverName
              ? t("tracking.driver", { name: tracking.data.driverName })
              : t("tracking.noDriver")}{" "}
            · {t("tracking.updated", { time: dateTime(tracking.data.updatedAt) })}
          </Notice>
          <Notice>{t("tracking.schematic")}</Notice>
        </Panel>
      ) : null}
      <Panel>
        <H2>{t("orders.timeline")}</H2>
        {steps.map((st) => {
          const at = reached.get(st);
          const current = st === o.state;
          return (
            <View
              key={st}
              style={{ flexDirection: "row", gap: 12, alignItems: "center" }}
              accessibilityState={{ selected: current }}
              testID={at ? "timeline-done" : "timeline-pending"}
            >
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  backgroundColor: at ? theme.color.brand.pink : "transparent",
                  borderWidth: 2,
                  borderColor: at ? theme.color.brand.pink : theme.color.text.secondary,
                }}
              />
              <View style={{ flex: 1 }}>
                <Text style={[s.p, current && { fontWeight: "700" }]}>{t(`status.${st}`)}</Text>
                {at ? <Notice>{dateTime(at)}</Notice> : null}
              </View>
            </View>
          );
        })}
      </Panel>
      <Panel>
        <H2>{t("orders.detail")}</H2>
        {o.lines.map((l) => (
          <P key={l.itemId}>
            {l.quantity} × {l.title} · {money(l.unitPrice.minorUnits * l.quantity)}
          </P>
        ))}
        <P>
          {t("checkout.summary.total")}: {money(o.total.minorUnits)}
        </P>
        <P>
          {t("orders.deliverTo")}: {address ? `${address.label} · ${address.line1}` : "…"}
        </P>
        <P>
          {t("orders.when")}:{" "}
          {o.window.kind === "ASAP" ? t("checkout.schedule.asap") : dateTime(o.window.start ?? o.createdAt)}
        </P>
      </Panel>
      {canRequestCancel(o.state) ? (
        <Button
          variant="destructive"
          label={t("orders.requestCancel")}
          disabled={busy}
          onPress={() => void act(() => api.requestOrderCancel(o.id))}
          testID="order-cancel"
        />
      ) : isTerminal(o.state) ? null : (
        <Notice>{t("orders.cancelNotAllowed")}</Notice>
      )}
      <Button
        variant="secondary"
        label={t("orders.getHelp")}
        onPress={() => navigate({ name: "support", orderId: o.id })}
        testID="order-help"
      />
      {sharedUrl || isTerminal(o.state) ? null : (
        <Panel>
          <H2>{t("sim.title")}</H2>
          <Notice>{t("orders.simNotice")}</Notice>
          <Button
            variant="secondary"
            label={t("orders.simAdvance")}
            disabled={busy}
            onPress={() => void act(() => api.sim.advanceOrders())}
            testID="order-advance"
          />
        </Panel>
      )}
    </Screen>
  );
}

/** CM-027: the customer answers a proposed substitution. Nothing changes until they do. */
function Substitutions({
  order,
  subs,
  onChanged,
}: {
  order: Order;
  subs: Substitution[];
  onChanged: () => void;
}) {
  const { api, t, money, dateTime, errorText, showToast } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const mine = subs.filter((x) => x.orderId === order.id);
  if (!mine.length) return null;

  const decide = async (x: Substitution, approve: boolean) => {
    setBusy(`${x.id}:${approve}`);
    try {
      await api.decideSubstitution(x.id, approve, x.version);
      showToast(t(approve ? "sub.approved" : "sub.removed"));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  };
  const signed = (minor: number) =>
    minor > 0
      ? t("sub.priceUp", { amount: money(minor) })
      : minor < 0
        ? t("sub.priceDown", { amount: money(-minor) })
        : t("sub.priceSame");

  return (
    <>
      {mine.map((x) => {
        if (x.state !== "AWAITING_APPROVAL") {
          return x.state === "APPROVED" || x.state === "REJECTED" || x.state === "EXPIRED" ? (
            <Notice key={x.id}>
              {t(`sub.history.${x.state}`, { original: x.originalTitle, proposed: x.proposedTitle ?? "" })}
            </Notice>
          ) : null;
        }
        const delta = x.proposedUnitPrice
          ? (x.proposedUnitPrice.minorUnits - x.originalUnitPrice.minorUnits) * x.quantity
          : 0;
        return (
          <Panel key={x.id} tone="warning" testID="substitution" alert>
            <H2>{t("sub.title")}</H2>
            <P>{t("sub.body", { qty: x.quantity, original: x.originalTitle, reason: x.reason })}</P>
            {x.proposedItemId && x.proposedUnitPrice ? (
              <>
                <Text style={[s.p, { fontWeight: "700" }]} testID="substitution-proposal">
                  {t("sub.proposal", {
                    proposed: x.proposedTitle ?? "",
                    price: money(x.proposedUnitPrice.minorUnits),
                  })}
                </Text>
                <P testID="substitution-total">
                  {t("sub.newTotal", {
                    total: money(order.total.minorUnits + delta),
                    delta: signed(delta),
                  })}
                </P>
              </>
            ) : (
              <P>{t("sub.none")}</P>
            )}
            <Notice>{t("sub.why.title")}</Notice>
            {x.rationale.map((r) => (
              <Notice key={r}>• {t(r as MessageKey)}</Notice>
            ))}
            <Notice>{t("sub.deadline", { time: dateTime(x.expiresAt) })}</Notice>
            <Row>
              {x.proposedItemId ? (
                <Button
                  label={t("sub.approve")}
                  loading={busy === `${x.id}:true`}
                  loadingLabel={t("common.loading")}
                  disabled={!!busy}
                  onPress={() => void decide(x, true)}
                  testID="substitution-approve"
                />
              ) : null}
              <Button
                variant="secondary"
                label={t("sub.remove")}
                loading={busy === `${x.id}:false`}
                loadingLabel={t("common.loading")}
                disabled={!!busy}
                onPress={() => void decide(x, false)}
                testID="substitution-remove"
              />
            </Row>
          </Panel>
        );
      })}
    </>
  );
}
