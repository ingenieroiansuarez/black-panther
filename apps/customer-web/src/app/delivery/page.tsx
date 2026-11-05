"use client";

import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { itemsByKind } from "@/lib/fixtures";

export default function DeliveryPage() {
  const { t } = useApp();
  return (
    <>
      <h1>{t("delivery.title")}</h1>
      <p className="lede">{t("delivery.body")}</p>
      <CatalogGrid items={itemsByKind("PRODUCT")} testId="delivery-grid" />
    </>
  );
}
