"use client";

import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { itemsByKind } from "@/lib/fixtures";

export default function EventsPage() {
  const { t } = useApp();
  return (
    <>
      <h1>{t("events.title")}</h1>
      <p className="lede">{t("events.body")}</p>
      <CatalogGrid items={itemsByKind("PACKAGE")} testId="events-grid" />
    </>
  );
}
