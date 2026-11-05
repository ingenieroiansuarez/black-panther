"use client";

import type { Order, Substitution } from "@bp/contracts";
import { Button, StatusBadge } from "@bp/ui-web";
import { useState } from "react";
import { useApp } from "@/lib/app-state";

/** SCR-CW-025: the customer answers a proposed substitution. Nothing changes until they do. */
export function SubstitutionPanel({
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
      {mine.map((x) =>
        x.state === "AWAITING_APPROVAL" ? (
          <section
            key={x.id}
            className="panel panel--attention"
            aria-labelledby={`sub-${x.id}`}
            data-testid="substitution"
          >
            <div className="panel__head">
              <h2 id={`sub-${x.id}`}>{t("sub.title")}</h2>
              <StatusBadge tone="warning" label={t("sub.state.AWAITING_APPROVAL")} />
            </div>
            <p>{t("sub.body", { qty: x.quantity, original: x.originalTitle, reason: x.reason })}</p>
            {x.proposedItemId && x.proposedUnitPrice ? (
              <>
                <p data-testid="substitution-proposal">
                  <strong>
                    {t("sub.proposal", {
                      proposed: x.proposedTitle ?? "",
                      price: money(x.proposedUnitPrice.minorUnits),
                    })}
                  </strong>
                </p>
                <p data-testid="substitution-total">
                  {t("sub.newTotal", {
                    total: money(
                      order.total.minorUnits +
                        (x.proposedUnitPrice.minorUnits - x.originalUnitPrice.minorUnits) * x.quantity
                    ),
                    delta: signed(
                      (x.proposedUnitPrice.minorUnits - x.originalUnitPrice.minorUnits) * x.quantity
                    ),
                  })}
                </p>
              </>
            ) : (
              <p>{t("sub.none")}</p>
            )}
            <details className="why">
              <summary>{t("sub.why.title")}</summary>
              <ul>
                {x.rationale.map((r) => (
                  <li key={r}>{t(r as Parameters<typeof t>[0])}</li>
                ))}
              </ul>
            </details>
            <p className="notice">{t("sub.deadline", { time: dateTime(x.expiresAt) })}</p>
            <div className="order-actions">
              {x.proposedItemId ? (
                <Button
                  loading={busy === `${x.id}:true`}
                  disabled={!!busy}
                  onClick={() => void decide(x, true)}
                  data-testid="substitution-approve"
                >
                  {t("sub.approve")}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                loading={busy === `${x.id}:false`}
                disabled={!!busy}
                onClick={() => void decide(x, false)}
                data-testid="substitution-remove"
              >
                {t("sub.remove")}
              </Button>
            </div>
          </section>
        ) : x.state === "APPROVED" || x.state === "REJECTED" || x.state === "EXPIRED" ? (
          <p key={x.id} className="notice" data-testid="substitution-history">
            {t(`sub.history.${x.state}`, { original: x.originalTitle, proposed: x.proposedTitle ?? "" })}
          </p>
        ) : null
      )}
    </>
  );
}
