import type { Cart, CheckoutSession, PaymentMethod, TimeWindow } from "@bp/contracts";
import {
  LA,
  addressPurpose,
  cartTotal,
  groupByProvider,
  lineTotal,
  localInputToIso,
  updateLine,
} from "@bp/domain";
import { Button, CartLine, EmptyState, LoadingSkeleton, TextField } from "@bp/ui-mobile";
import { useRef, useState } from "react";
import { View } from "react-native";
import { newIdempotencyKey, useApp, useAsync } from "../state";
import {
  Checkbox,
  ErrorState,
  H1,
  H2,
  Notice,
  P,
  Panel,
  Radio,
  Row,
  Screen,
  Strong,
  useProviders,
} from "../ui";

export function CartScreen() {
  const { api, t, money, cart, setCart, refreshCart, cartFailed, errorText, showToast, navigate, reset } =
    useApp();
  const providerName = useProviders();
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checkoutKey = useRef<string | null>(null);

  if (!cart)
    return cartFailed ? (
      <ErrorState message={t("cart.loadError")} onRetry={() => void refreshCart()} />
    ) : (
      <LoadingSkeleton label={t("common.loading")} lines={4} />
    );
  if (cart.lines.length === 0) {
    return (
      <Screen testID="cart-empty">
        <EmptyState
          title={t("cart.empty.title")}
          body={t("cart.empty.body")}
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

  const title = (itemId: string) => catalog.data?.find((c) => c.id === itemId)?.title ?? "…";
  const selected = cart.lines.filter((l) => l.selected);
  /** Optimistic update, reconciled with the API or reverted on failure. */
  const mutate = async (optimistic: Cart | null, fn: () => Promise<Cart>) => {
    checkoutKey.current = null;
    if (optimistic) setCart(optimistic);
    try {
      setCart(await fn());
    } catch (e) {
      showToast(errorText(e));
      await refreshCart();
    }
  };
  const patched = (lineId: string, patch: { quantity?: number; selected?: boolean }) => {
    try {
      return updateLine(cart, lineId, patch);
    } catch {
      return null;
    }
  };

  const checkout = async () => {
    setPending(true);
    setError(null);
    checkoutKey.current ??= newIdempotencyKey("checkout");
    try {
      const cs = await api.createCheckout(
        {
          cartId: cart.id,
          selectedLineIds: selected.map((l) => l.id),
          mode: selected.length === cart.lines.length ? "COMBINED" : "PARTIAL",
        },
        checkoutKey.current
      );
      navigate({ name: "checkout", id: cs.id });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <Screen testID="cart">
      <H1>{t("cart.title")}</H1>
      <Notice>{t("cart.selectHint")}</Notice>
      {[...groupByProvider(cart.lines).entries()].map(([providerId, lines]) => (
        <View key={providerId} style={{ gap: 8 }}>
          <H2>{providerName(providerId)}</H2>
          {lines.map((line) => {
            const name = title(line.itemId);
            return (
              <View
                key={line.id}
                style={{ flexDirection: "row", alignItems: "center" }}
                testID={`cart-line-${line.itemId}`}
              >
                <Checkbox
                  label={t("cart.select", { title: name })}
                  checked={line.selected}
                  onPress={() =>
                    void mutate(patched(line.id, { selected: !line.selected }), () =>
                      api.updateCartLine(line.id, { selected: !line.selected })
                    )
                  }
                />
                <View style={{ flex: 1 }}>
                  <CartLine
                    title={name}
                    providerLabel={t(`catalog.kind.${line.kind}`)}
                    quantity={line.quantity}
                    totalLabel={money(lineTotal(line).minorUnits)}
                    labels={{
                      quantity: t(line.kind === "SERVICE" ? "cart.hours" : "cart.quantity"),
                      increase: t("cart.increase", { title: name }),
                      decrease: t("cart.decrease", { title: name }),
                      remove: t("cart.remove", { title: name }),
                    }}
                    onQuantityChange={(quantity) =>
                      void mutate(patched(line.id, { quantity }), () =>
                        api.updateCartLine(line.id, { quantity })
                      )
                    }
                    onRemove={() => void mutate(null, () => api.removeCartLine(line.id))}
                  />
                </View>
              </View>
            );
          })}
        </View>
      ))}
      {error ? (
        <Panel tone="danger" alert testID="cart-error">
          <P>{error}</P>
        </Panel>
      ) : null}
      <Row>
        <P>{t("cart.subtotal")}:</P>
        <Strong testID="cart-subtotal">{money(cartTotal(selected).minorUnits)}</Strong>
      </Row>
      <Button
        label={t("cart.checkoutSelected", { count: selected.length })}
        disabled={selected.length === 0}
        loading={pending}
        loadingLabel={t("common.loading")}
        onPress={() => void checkout()}
        testID="checkout"
      />
    </Screen>
  );
}

const METHODS: PaymentMethod[] = ["SIM_CARD_OK", "SIM_CARD_DECLINE", "SIM_WALLET"];

export function CheckoutScreen({ id }: { id: string }) {
  const { api, t, money, cart, setCart, errorText, refreshCart, reset, replace } = useApp();
  const session = useAsync(() => api.getCheckout(id), [api, id]);
  const addresses = useAsync(() => api.listAddresses(), [api]);
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const wallet = useAsync(() => api.getWallet(), [api]);
  const [addressId, setAddressId] = useState("");
  const [when, setWhen] = useState<"ASAP" | "SCHEDULED">("ASAP");
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleError, setScheduleError] = useState<string>();
  const [method, setMethod] = useState<PaymentMethod>("SIM_CARD_OK");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const confirmKey = useRef<{ sessionId: string; key: string } | null>(null);

  if (session.loading && !session.data) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (session.error || !session.data)
    return <ErrorState message={errorText(session.error)} onRetry={session.reload} />;
  const cs = session.data;
  const lineOf = (lineId: string) => cart?.lines.find((l) => l.id === lineId);
  const title = (lineId: string) => catalog.data?.find((c) => c.id === lineOf(lineId)?.itemId)?.title ?? "…";
  const chosenAddress = addressId || addresses.data?.[0]?.id || "";
  // A bartender comes to an address; nothing is delivered to it (ADR-027 rule 4).
  const purpose = addressPurpose((cs?.selectedLineIds ?? []).map((l) => lineOf(l)?.kind ?? "PRODUCT"));

  const update = async (next: CheckoutSession) => {
    session.setData(next);
    if (next.state === "COMPLETED" || next.state === "PARTIALLY_COMPLETED") await refreshCart();
  };

  const resolve = async (lineId: string, action: "ACCEPT_AVAILABLE" | "REMOVE") => {
    setBusy(true);
    try {
      await update(await api.resolveCheckoutIssue(cs.id, lineId, action));
      setCart(await api.getCart());
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const placeOrder = async () => {
    setFormError(null);
    setScheduleError(undefined);
    if (!chosenAddress) return setFormError(t("checkout.chooseAddress"));
    let window: TimeWindow = { kind: "ASAP", timeZone: LA };
    if (when === "SCHEDULED") {
      const iso = localInputToIso(scheduledAt.trim().replace(" ", "T"));
      if (!iso || new Date(iso) <= new Date()) return setScheduleError(t("checkout.schedule.invalid"));
      window = { kind: "SCHEDULED", start: iso, timeZone: LA };
    }
    if (confirmKey.current?.sessionId !== cs.id)
      confirmKey.current = { sessionId: cs.id, key: newIdempotencyKey("confirm") };
    setBusy(true);
    try {
      await update(
        await api.confirmCheckout(
          cs.id,
          { addressId: chosenAddress, window, paymentMethod: method },
          confirmKey.current.key
        )
      );
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const retryWithNewSession = async () => {
    setBusy(true);
    try {
      const fresh = await api.createCheckout(
        { cartId: cs.cartId, selectedLineIds: cs.selectedLineIds, mode: cs.mode },
        newIdempotencyKey("checkout")
      );
      replace({ name: "checkout", id: fresh.id });
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (cs.state === "COMPLETED" || cs.state === "PARTIALLY_COMPLETED") {
    return (
      <Screen testID="checkout-success">
        <H1>{t("checkout.success.title")}</H1>
        <P>{t("checkout.success.body", { count: cs.orderIds.length })}</P>
        {cs.retainedLineIds.length ? (
          <Panel>
            <P testID="retained-notice">{t("cart.retainedNotice", { count: cs.retainedLineIds.length })}</P>
          </Panel>
        ) : null}
        <Button
          label={t("checkout.success.viewOrders")}
          onPress={() => reset({ name: "orders" })}
          testID="view-orders"
        />
      </Screen>
    );
  }

  if (cs.state === "FAILED") {
    return (
      <Screen testID="checkout-declined">
        <H1>{t("checkout.title")}</H1>
        <Panel tone="danger" alert>
          <P>
            {cs.failureCode === "WALLET_INSUFFICIENT"
              ? t("checkout.walletInsufficient")
              : t("checkout.declined")}
          </P>
        </Panel>
        <Button
          label={t("checkout.tryAgain")}
          loading={busy}
          loadingLabel={t("common.loading")}
          onPress={() => void retryWithNewSession()}
          testID="retry-payment"
        />
      </Screen>
    );
  }

  if (cs.state === "CANCELLED") {
    return (
      <Screen>
        <P>{t("checkout.cancelled")}</P>
        <Button label={t("nav.cart")} onPress={() => reset({ name: "cart" })} />
      </Screen>
    );
  }

  return (
    <Screen testID="checkout-page">
      <H1>{t("checkout.title")}</H1>
      {cs.state === "REQUIRES_ACTION" ? (
        <Panel tone="warning" testID="checkout-issues">
          <H2>{t("checkout.issues.title")}</H2>
          <P>{t("checkout.issues.body")}</P>
          {cs.issues.map((i) => (
            <View key={i.lineId} style={{ gap: 8 }}>
              <P>
                {i.available > 0
                  ? t("checkout.issues.only", {
                      title: title(i.lineId),
                      available: i.available,
                      quantity: lineOf(i.lineId)?.quantity ?? 0,
                    })
                  : t("checkout.issues.soldOut", { title: title(i.lineId) })}
              </P>
              <Row>
                {i.available > 0 ? (
                  <Button
                    label={t("checkout.issues.accept", { available: i.available })}
                    disabled={busy}
                    onPress={() => void resolve(i.lineId, "ACCEPT_AVAILABLE")}
                  />
                ) : null}
                <Button
                  variant="secondary"
                  label={t("checkout.issues.remove")}
                  disabled={busy}
                  onPress={() => void resolve(i.lineId, "REMOVE")}
                />
              </Row>
            </View>
          ))}
        </Panel>
      ) : null}

      <H2>
        {t(
          purpose === "SERVICE"
            ? "checkout.address.titleService"
            : purpose === "BOTH"
              ? "checkout.address.titleBoth"
              : "checkout.address.title"
        )}
      </H2>
      <Notice>{t("checkout.address.testOnly")}</Notice>
      {addresses.error ? (
        <ErrorState message={errorText(addresses.error)} onRetry={addresses.reload} />
      ) : null}
      {(addresses.data ?? []).map((a) => (
        <Radio
          key={a.id}
          label={`${a.label} · ${a.line1}`}
          checked={chosenAddress === a.id}
          onPress={() => setAddressId(a.id)}
        />
      ))}

      <H2>{t("checkout.schedule.title")}</H2>
      <Radio
        label={t("checkout.schedule.asap")}
        checked={when === "ASAP"}
        onPress={() => setWhen("ASAP")}
        testID="when-asap"
      />
      <Radio
        label={t("checkout.schedule.scheduled")}
        checked={when === "SCHEDULED"}
        onPress={() => setWhen("SCHEDULED")}
        testID="when-scheduled"
      />
      {when === "SCHEDULED" ? (
        <TextField
          label={t("checkout.schedule.time")}
          hint={t("mobile.dateFormat")}
          placeholder="2027-01-15 20:00"
          value={scheduledAt}
          onChangeText={setScheduledAt}
          error={scheduleError}
          autoCapitalize="none"
          testID="schedule-input"
        />
      ) : null}

      <H2>{t("checkout.payment.title")}</H2>
      <Notice>{t("checkout.payment.notice")}</Notice>
      {METHODS.map((m) => (
        <Radio
          key={m}
          label={t(`checkout.payment.${m}`)}
          checked={method === m}
          onPress={() => setMethod(m)}
          testID={`pay-${m}`}
        />
      ))}
      {wallet.data ? (
        <Notice>{t("checkout.walletBalance", { amount: money(wallet.data.balance.minorUnits) })}</Notice>
      ) : null}

      <H2>{t("checkout.summary.title")}</H2>
      {cs.groups.map((g) => (
        <Row key={g.providerId}>
          <P>{g.lineIds.map((l) => title(l)).join(", ")}</P>
        </Row>
      ))}
      <Row>
        <P>{t("checkout.summary.total")}:</P>
        <Strong testID="checkout-total">{money(cs.total.minorUnits)}</Strong>
      </Row>
      {cs.retainedLineIds.length ? (
        <Notice>{t("cart.retainedNotice", { count: cs.retainedLineIds.length })}</Notice>
      ) : null}
      {formError ? (
        <Panel tone="danger" alert>
          <P>{formError}</P>
        </Panel>
      ) : null}
      {cs.state === "AWAITING_PAYMENT" ? (
        <Button
          label={t("checkout.placeOrder")}
          loading={busy}
          loadingLabel={t("checkout.placing")}
          onPress={() => void placeOrder()}
          testID="place-order"
        />
      ) : null}
    </Screen>
  );
}
