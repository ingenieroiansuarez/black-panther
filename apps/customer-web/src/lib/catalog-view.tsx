"use client";

import type { BookingState, CatalogItem, OrderState } from "@bp/contracts";
import { Button, EmptyState, Icon, LoadingSkeleton, ProductCard, type StatusTone } from "@bp/ui-web";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApp } from "./app-state";
import { useAsync } from "./use-async";

export function usePriceLabel() {
  const { t, money } = useApp();
  return (item: Pick<CatalogItem, "price" | "priceUnit">) => {
    const price = money(item.price.minorUnits);
    return item.priceUnit === "HOUR"
      ? t("catalog.perHour", { price })
      : item.priceUnit === "FROM"
        ? t("catalog.from", { price })
        : price;
  };
}

export function useProviders() {
  const { api } = useApp();
  const { data } = useAsync(() => api.listProviders(), [api]);
  return (id: string) => data?.find((p) => p.id === id)?.name ?? "";
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useApp();
  return (
    <div role="alert" data-testid="error-state">
      <EmptyState
        title={t("common.error.title")}
        body={message}
        action={
          onRetry ? (
            <Button variant="secondary" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

export function GridSkeleton({ count = 4 }: { count?: number }) {
  const { t } = useApp();
  return (
    <div className="grid">
      {Array.from({ length: count }, (_, i) => (
        <LoadingSkeleton key={i} label={t("common.loading")} variant="card" lines={2} />
      ))}
    </div>
  );
}

export function useAddToCart() {
  const { api, t, setCart, showToast, errorText } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const add = async (item: CatalogItem, quantity = 1) => {
    setBusy(item.id);
    try {
      setCart(await api.addToCart(item.id, quantity));
      showToast(t("catalog.addedToCart", { title: item.title }));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return { add, busy };
}

export function CatalogGrid({
  kinds,
  limit,
  testId,
  filter,
  emptyTitle,
}: {
  kinds: CatalogItem["kind"][];
  limit?: number;
  testId?: string;
  /** Client-side refinement (search text, provider); the kinds still scope the request. */
  filter?: (item: CatalogItem) => boolean;
  emptyTitle?: string;
}) {
  const { api, t, errorText } = useApp();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const { add, busy } = useAddToCart();
  const router = useRouter();
  const { data, error, loading, reload } = useAsync(() => api.listCatalog(kinds), [api, kinds.join()]);

  if (loading && !data) return <GridSkeleton count={limit ?? 4} />;
  if (error) return <ErrorState message={errorText(error)} onRetry={reload} />;
  const items = (data ?? []).filter((c) => !filter || filter(c)).slice(0, limit);
  if (!items.length && emptyTitle) return <EmptyState title={emptyTitle} testId="catalog-empty" />;
  return (
    <div className="grid" data-testid={testId}>
      {items.map((item) => (
        <div key={item.id} className="card-wrap">
          <ProductCard
            testId={`item-${item.id}`}
            title={item.title}
            priceLabel={priceLabel(item)}
            providerLabel={t("catalog.provider", { provider: providerName(item.providerId) })}
            kindLabel={t(`catalog.kind.${item.kind}`)}
            actionLabel={
              item.kind === "PACKAGE"
                ? t("catalog.customize")
                : busy === item.id
                  ? t("common.loading")
                  : t("catalog.addToCart")
            }
            actionAccessibleLabel={
              item.kind === "PACKAGE"
                ? `${t("catalog.customize")}: ${item.title}`
                : t("catalog.addToCartLabel", { title: item.title })
            }
            unavailable={item.available === 0}
            unavailableLabel={t("catalog.outOfStock")}
            onAction={() =>
              item.kind === "PACKAGE" ? router.push(`/events/new?package=${item.id}`) : void add(item)
            }
            art={{ kind: item.kind, seed: item.id }}
            extra={
              <Link className="card-link" href={`/items/${item.id}`}>
                {t("catalog.viewDetails")}
                <span className="bp-visually-hidden">: {item.title}</span>
                <Icon name="arrowRight" />
              </Link>
            }
          />
        </div>
      ))}
    </div>
  );
}

export const bookingTone = (s: BookingState): StatusTone =>
  s === "COMPLETED" || s === "CONFIRMED"
    ? "success"
    : s === "DECLINED" || s === "CANCELLED" || s === "EXPIRED" || s === "DISPUTED"
      ? "danger"
      : s === "PENDING_ACCEPTANCE" || s === "REQUESTED"
        ? "warning"
        : "info";

export const orderTone = (s: OrderState): StatusTone =>
  s === "FULFILLED"
    ? "success"
    : s === "CANCELLED" || s === "REJECTED" || s === "FULFILLMENT_FAILED"
      ? "danger"
      : s === "CANCEL_REQUESTED" || s === "CANCEL_DENIED"
        ? "warning"
        : "info";
