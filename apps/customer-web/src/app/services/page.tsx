"use client";

import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { itemsByKind } from "@/lib/fixtures";

export default function ServicesPage() {
  const { t } = useApp();
  return (
    <>
      <h1>{t("services.title")}</h1>
      <p className="lede">{t("services.body")}</p>
      <CatalogGrid items={itemsByKind("SERVICE", "RENTAL")} testId="services-grid" />
    </>
  );
}
