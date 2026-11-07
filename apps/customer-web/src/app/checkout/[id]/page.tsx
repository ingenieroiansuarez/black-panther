"use client";

import type { CheckoutSession, PaymentMethod, TimeWindow } from "@bp/contracts";
import { addressPurpose, LA } from "@bp/domain";
import { Button, EmptyState, LoadingSkeleton, StatusBadge, TextField } from "@bp/ui-web";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { newIdempotencyKey } from "@/lib/api";
import { useApp } from "@/lib/app-state";
import { ErrorState, useProviders } from "@/lib/catalog-view";
import { localInputToIso } from "@/lib/time";
import { useAsync } from "@/lib/use-async";

const METHODS: PaymentMethod[] = ["SIM_CARD_OK", "SIM_CARD_DECLINE", "SIM_WALLET"];

export default function CheckoutPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { api, t, money, errorText, refreshCart, cart } = useApp();
  const providerName = useProviders();
  const session = useAsync(() => api.getCheckout(id), [api, id]);
  const addresses = useAsync(() => api.listAddresses(), [api]);
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const wallet = useAsync(() => api.getWallet(), [api]);

  const [addressId, setAddressId] = useState<string>("");
  const [showNewAddress, setShowNewAddress] = useState(false);
  const [newAddr, setNewAddr] = useState({
    label: "",
    line1: "",
    city: "San Diego",
    postalCode: "",
    deliveryNotes: "",
  });
  const [addrErrors, setAddrErrors] = useState<Record<string, string>>({});
  const [when, setWhen] = useState<"ASAP" | "SCHEDULED">("ASAP");
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleError, setScheduleError] = useState<string>();
  const [method, setMethod] = useState<PaymentMethod>("SIM_CARD_OK");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Stable key for this confirmation intent: a network retry reuses it, so orders are never duplicated.
  const confirmKey = useRef<{ sessionId: string; key: string } | null>(null);

  const cs = session.data;
  if (session.loading && !cs) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (session.error || !cs) return <ErrorState message={errorText(session.error)} onRetry={session.reload} />;

  const title = (lineId: string) => {
    const line = cart?.lines.find((l) => l.id === lineId);
    return catalog.data?.find((c) => c.id === line?.itemId)?.title ?? "…";
  };
  const qty = (lineId: string) => cart?.lines.find((l) => l.id === lineId)?.quantity ?? 0;
  const chosenAddress = addressId || addresses.data?.[0]?.id || "";
  // A bartender comes to an address; nothing is delivered to it (ADR-027 rule 4).
  const purpose = addressPurpose(
    cs.selectedLineIds.map((id) => cart?.lines.find((l) => l.id === id)?.kind ?? "PRODUCT")
  );
  const addressTitle = t(
    purpose === "SERVICE"
      ? "checkout.address.titleService"
      : purpose === "BOTH"
        ? "checkout.address.titleBoth"
        : "checkout.address.title"
  );

  const update = (next: CheckoutSession) => {
    session.setData(next);
    void refreshCart();
  };

  if (cs.state === "COMPLETED" || cs.state === "PARTIALLY_COMPLETED") {
    return (
      <section className="confirmation" data-testid="checkout-success">
        <StatusBadge tone="success" label={t("checkout.success.title")} />
        <h1>{t("checkout.success.title")}</h1>
        <p>{t("checkout.success.body", { count: cs.orderIds.length })}</p>
        {cs.retainedLineIds.length > 0 ? (
          <p className="notice" data-testid="retained-notice">
            {t("cart.retainedNotice", { count: cs.retainedLineIds.length })}
          </p>
        ) : null}
        <Link href="/orders" className="bp-btn bp-btn--primary bp-btn--md" data-testid="view-orders">
          {t("checkout.success.viewOrders")}
        </Link>
      </section>
    );
  }

  if (cs.state === "CANCELLED") {
    return <EmptyState title={t("checkout.cancelled")} action={<Link href="/cart">{t("nav.cart")}</Link>} />;
  }

  const resolve = async (lineId: string, action: "ACCEPT_AVAILABLE" | "REMOVE") => {
    setBusy(true);
    try {
      update(await api.resolveCheckoutIssue(cs.id, lineId, action));
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveAddress = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!newAddr.label.trim()) errs.label = t("form.required");
    if (!newAddr.line1.trim()) errs.line1 = t("form.required");
    if (!newAddr.city.trim()) errs.city = t("form.required");
    if (!/^\d{5}$/.test(newAddr.postalCode)) errs.postalCode = t("checkout.address.invalidZip");
    setAddrErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      const a = await api.addAddress({ ...newAddr, deliveryNotes: newAddr.deliveryNotes || undefined });
      addresses.setData([...(addresses.data ?? []), a]);
      setAddressId(a.id);
      setShowNewAddress(false);
    } catch (err) {
      setFormError(errorText(err));
    }
  };

  const placeOrder = async () => {
    setFormError(null);
    setScheduleError(undefined);
    if (!chosenAddress) {
      setFormError(t("checkout.chooseAddress"));
      return;
    }
    let window: TimeWindow = { kind: "ASAP", timeZone: LA };
    if (when === "SCHEDULED") {
      const iso = localInputToIso(scheduledAt);
      if (!iso || new Date(iso) <= new Date()) {
        setScheduleError(t("checkout.schedule.invalid"));
        return;
      }
      window = { kind: "SCHEDULED", start: iso, timeZone: LA };
    }
    if (confirmKey.current?.sessionId !== cs.id) {
      confirmKey.current = { sessionId: cs.id, key: newIdempotencyKey("confirm") };
    }
    setBusy(true);
    try {
      update(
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
      router.replace(`/checkout/${fresh.id}`);
    } catch (e) {
      setFormError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="checkout" data-testid="checkout-page">
      <h1>{t("checkout.title")}</h1>

      {cs.state === "REQUIRES_ACTION" ? (
        <section
          className="panel panel--warning"
          aria-labelledby="issues-title"
          data-testid="checkout-issues"
        >
          <h2 id="issues-title">{t("checkout.issues.title")}</h2>
          <p>{t("checkout.issues.body")}</p>
          <ul className="issue-list">
            {cs.issues.map((i) => (
              <li key={i.lineId}>
                <span>
                  {i.available > 0
                    ? t("checkout.issues.only", {
                        title: title(i.lineId),
                        available: i.available,
                        quantity: qty(i.lineId),
                      })
                    : t("checkout.issues.soldOut", { title: title(i.lineId) })}
                </span>
                <span className="issue-actions">
                  {i.available > 0 ? (
                    <Button disabled={busy} onClick={() => void resolve(i.lineId, "ACCEPT_AVAILABLE")}>
                      {t("checkout.issues.accept", { available: i.available })}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void resolve(i.lineId, "REMOVE")}
                  >
                    {t("checkout.issues.remove")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {cs.state === "FAILED" ? (
        <section className="panel panel--danger" role="alert" data-testid="checkout-declined">
          <p>
            {cs.failureCode === "WALLET_INSUFFICIENT"
              ? t("checkout.walletInsufficient")
              : t("checkout.declined")}
          </p>
          <Button
            onClick={() => void retryWithNewSession()}
            loading={busy}
            loadingLabel={t("common.loading")}
          >
            {t("checkout.tryAgain")}
          </Button>
        </section>
      ) : null}

      <section className="panel" aria-labelledby="addr-title">
        <h2 id="addr-title">{addressTitle}</h2>
        <p className="notice">{t("checkout.address.testOnly")}</p>
        {addresses.loading && !addresses.data ? (
          <LoadingSkeleton label={t("common.loading")} lines={2} />
        ) : (
          <fieldset className="choice-list">
            <legend className="bp-visually-hidden">{addressTitle}</legend>
            {(addresses.data ?? []).map((a) => (
              <label key={a.id} className="choice">
                <input
                  type="radio"
                  name="address"
                  value={a.id}
                  checked={chosenAddress === a.id}
                  onChange={() => setAddressId(a.id)}
                />
                <span>
                  <strong>{a.label}</strong> · {a.line1}, {a.city} {a.postalCode}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {showNewAddress ? (
          <form
            className="address-form"
            onSubmit={(e) => void saveAddress(e)}
            noValidate
            data-testid="address-form"
          >
            <TextField
              label={t("checkout.address.label")}
              value={newAddr.label}
              error={addrErrors.label}
              onChange={(e) => setNewAddr({ ...newAddr, label: e.target.value })}
            />
            <TextField
              label={t("checkout.address.line1")}
              value={newAddr.line1}
              error={addrErrors.line1}
              autoComplete="off"
              onChange={(e) => setNewAddr({ ...newAddr, line1: e.target.value })}
            />
            <TextField
              label={t("checkout.address.city")}
              value={newAddr.city}
              error={addrErrors.city}
              onChange={(e) => setNewAddr({ ...newAddr, city: e.target.value })}
            />
            <TextField
              label={t("checkout.address.postalCode")}
              value={newAddr.postalCode}
              error={addrErrors.postalCode}
              inputMode="numeric"
              onChange={(e) => setNewAddr({ ...newAddr, postalCode: e.target.value })}
            />
            <TextField
              label={t("checkout.address.notes")}
              requirementLabel={t("form.optional")}
              value={newAddr.deliveryNotes}
              onChange={(e) => setNewAddr({ ...newAddr, deliveryNotes: e.target.value })}
            />
            <Button type="submit" variant="secondary">
              {t("checkout.address.save")}
            </Button>
          </form>
        ) : (
          <Button variant="tertiary" onClick={() => setShowNewAddress(true)} data-testid="add-address">
            {t("checkout.address.add")}
          </Button>
        )}
      </section>

      <section className="panel" aria-labelledby="when-title">
        <h2 id="when-title">{t("checkout.schedule.title")}</h2>
        <fieldset className="choice-list">
          <legend className="bp-visually-hidden">{t("checkout.schedule.title")}</legend>
          <label className="choice">
            <input type="radio" name="when" checked={when === "ASAP"} onChange={() => setWhen("ASAP")} />
            <span>{t("checkout.schedule.asap")}</span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="when"
              checked={when === "SCHEDULED"}
              onChange={() => setWhen("SCHEDULED")}
              data-testid="when-scheduled"
            />
            <span>{t("checkout.schedule.scheduled")}</span>
          </label>
        </fieldset>
        {when === "SCHEDULED" ? (
          <TextField
            type="datetime-local"
            label={t("checkout.schedule.time")}
            value={scheduledAt}
            error={scheduleError}
            onChange={(e) => setScheduledAt(e.target.value)}
            data-testid="schedule-input"
          />
        ) : null}
      </section>

      <section className="panel" aria-labelledby="pay-title">
        <h2 id="pay-title">{t("checkout.payment.title")}</h2>
        <p className="notice">{t("checkout.payment.notice")}</p>
        <fieldset className="choice-list">
          <legend className="bp-visually-hidden">{t("checkout.payment.title")}</legend>
          {METHODS.map((m) => (
            <label key={m} className="choice">
              <input
                type="radio"
                name="payment"
                value={m}
                checked={method === m}
                onChange={() => setMethod(m)}
                data-testid={`pay-${m}`}
              />
              <span>
                {t(`checkout.payment.${m}`)}
                {m === "SIM_WALLET" && wallet.data ? (
                  <span className="muted" data-testid="wallet-available">
                    {" · "}
                    {t("checkout.walletBalance", { amount: money(wallet.data.balance.minorUnits) })}
                  </span>
                ) : null}
              </span>
            </label>
          ))}
        </fieldset>
      </section>

      <section className="panel" aria-labelledby="sum-title">
        <h2 id="sum-title">{t("checkout.summary.title")}</h2>
        {cs.groups.map((g) => (
          <div key={g.providerId} className="summary-group">
            <h3>{providerName(g.providerId)}</h3>
            <ul>
              {g.lineIds.map((l) => (
                <li key={l}>
                  {qty(l)} × {title(l)}
                </li>
              ))}
            </ul>
            <p>{money(g.subtotal.minorUnits)}</p>
          </div>
        ))}
        {cs.retainedLineIds.length > 0 ? (
          <p className="notice">{t("cart.retainedNotice", { count: cs.retainedLineIds.length })}</p>
        ) : null}
        <p className="summary-total">
          {t("checkout.summary.total")}:{" "}
          <strong data-testid="checkout-total">{money(cs.total.minorUnits)}</strong>
        </p>
      </section>

      {formError ? (
        <p role="alert" className="form-error" data-testid="checkout-error">
          {formError}
        </p>
      ) : null}

      {cs.state === "AWAITING_PAYMENT" ? (
        <Button
          size="lg"
          fullWidth
          loading={busy}
          loadingLabel={t("checkout.placing")}
          onClick={() => void placeOrder()}
          data-testid="place-order"
        >
          {t("checkout.placeOrder")}
        </Button>
      ) : null}
    </div>
  );
}
