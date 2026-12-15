"use client";

import { Button, LoadingSkeleton, ProductArt, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState, useAddToCart, usePriceLabel, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

export default function ItemPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, errorText, live } = useApp();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const { add, busy } = useAddToCart();
  const [qty, setQty] = useState(1);
  const { data: item, error, loading, reload } = useAsync(() => api.getItem(id), [api, id, live]);

  if (loading && !item) return <LoadingSkeleton label={t("common.loading")} variant="card" lines={4} />;
  if (error || !item) return <ErrorState message={errorText(error)} onRetry={reload} />;

  const max = item.available ?? 99;
  const soldOut = item.available === 0;
  return (
    <article className="detail" data-testid="item-detail">
      <div className="detail__media" aria-hidden="true">
        <ProductArt kind={item.kind} seed={item.id} />
      </div>
      <div className="detail__body">
        <StatusBadge tone="brand" label={t(`catalog.kind.${item.kind}`)} />
        <h1>{item.title}</h1>
        <p className="lede">
          <Link href={`/providers/${item.providerId}`} data-testid="provider-link">
            {t("catalog.provider", { provider: providerName(item.providerId) })}
          </Link>
        </p>
        <p>{item.description}</p>
        <p className="detail__price">{priceLabel(item)}</p>
        <p>
          {soldOut ? (
            <StatusBadge tone="warning" label={t("catalog.outOfStock")} />
          ) : item.available === null ? (
            <StatusBadge tone="info" label={t("catalog.availableBySlot")} />
          ) : (
            <StatusBadge tone="success" label={t("catalog.available", { count: item.available })} />
          )}
        </p>
        {!soldOut ? (
          <div className="detail__actions">
            <div
              className="qty"
              role="group"
              aria-label={t(item.kind === "SERVICE" ? "cart.hours" : "cart.quantity")}
              hidden={item.kind === "PACKAGE"}
            >
              <Button
                variant="secondary"
                aria-label={t("cart.decrease", { title: item.title })}
                disabled={qty <= 1}
                onClick={() => setQty(qty - 1)}
              >
                −
              </Button>
              <output aria-live="polite" data-testid="detail-qty">
                {qty}
              </output>
              <Button
                variant="secondary"
                aria-label={t("cart.increase", { title: item.title })}
                disabled={qty >= max}
                onClick={() => setQty(qty + 1)}
              >
                +
              </Button>
            </div>
            {item.kind === "PACKAGE" ? (
              <Link
                href={`/events/new?package=${item.id}`}
                className="bp-btn bp-btn--primary"
                data-testid="detail-customize"
              >
                {t("catalog.customize")}
              </Link>
            ) : (
              <Button
                size="lg"
                loading={busy === item.id}
                loadingLabel={t("common.loading")}
                onClick={() => void add(item, qty)}
                data-testid="detail-add"
              >
                {t("catalog.addToCart")}
              </Button>
            )}
          </div>
        ) : null}
        <Link href="/">{t("common.backHome")}</Link>
      </div>
    </article>
  );
}
