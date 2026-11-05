"use client";

import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";

export default function DeliveryPage() {
  const { t } = useApp();
  return (
    <>
      <h1>{t("delivery.title")}</h1>
      <p className="lede">{t("delivery.body")}</p>
      <CatalogGrid kinds={["PRODUCT"]} testId="delivery-grid" />
    </>
  );
}
