"use client";

import { isServiceOnly, orderStatusKey } from "@bp/domain";
import { EmptyState, LoadingSkeleton, PantherMark, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useApp } from "@/lib/app-state";
import { ErrorState, orderTone, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

export default function OrdersPage() {
  const { api, t, money, dateTime, errorText, live } = useApp();
  const providerName = useProviders();
  const { data, error, loading, reload } = useAsync(() => api.listOrders(), [api, live]);

  if (loading && !data) return <LoadingSkeleton label={t("common.loading")} lines={5} />;
  if (error) return <ErrorState message={errorText(error)} onRetry={reload} />;
  if (!data?.length) {
    return (
      <EmptyState
        testId="orders-empty"
        illustration={<PantherMark label="" size={72} />}
        title={t("orders.empty.title")}
        body={t("orders.empty.body")}
        action={<Link href="/delivery">{t("cart.empty.action")}</Link>}
      />
    );
  }
  return (
    <>
      <h1>{t("orders.title")}</h1>
      <ul className="order-list" data-testid="order-list">
        {data.map((o) => (
          <li key={o.id}>
            <Link href={`/orders/${o.id}`} className="order-card" data-testid="order-card">
              <span className="order-card__top">
                <strong>{providerName(o.providerId)}</strong>
                <StatusBadge tone={orderTone(o.state)} label={t(orderStatusKey(o))} />
              </span>
              <span className="order-card__meta">
                {t("orders.placedAt", { date: dateTime(o.createdAt) })} ·{" "}
                {t(isServiceOnly(o.lines) ? "orders.hours" : "orders.items", {
                  count: o.lines.reduce((n, l) => n + l.quantity, 0),
                })}
              </span>
              <span className="order-card__total">{money(o.total.minorUnits)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
