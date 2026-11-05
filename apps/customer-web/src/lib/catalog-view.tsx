"use client";

import { ProductCard } from "@bp/ui-web";
import { providers, type CatalogItem } from "./fixtures";
import { useApp } from "./app-state";

export function useItemLabels() {
  const { t, money } = useApp();
  return (item: CatalogItem) => {
    const price = money(item.priceMinor);
    return {
      priceLabel:
        item.priceUnit === "hour"
          ? t("catalog.perHour", { price })
          : item.priceUnit === "from"
            ? t("catalog.from", { price })
            : price,
      providerLabel: t("catalog.provider", { provider: providers[item.providerId]?.name ?? "" }),
      kindLabel: t(`catalog.kind.${item.kind}`),
    };
  };
}

export function CatalogGrid({ items, testId }: { items: CatalogItem[]; testId?: string }) {
  const { t, dispatch, showToast } = useApp();
  const labels = useItemLabels();
  return (
    <div className="grid" data-testid={testId}>
      {items.map((item) => (
        <ProductCard
          key={item.id}
          testId={`item-${item.id}`}
          title={item.title}
          {...labels(item)}
          actionLabel={t("catalog.addToCart")}
          actionAccessibleLabel={t("catalog.addToCartLabel", { title: item.title })}
          unavailable={!item.inStock}
          unavailableLabel={t("catalog.outOfStock")}
          onAction={() => {
            dispatch({ type: "add", item });
            showToast(t("catalog.addedToCart", { title: item.title }));
          }}
        />
      ))}
    </div>
  );
}
