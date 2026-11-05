"use client";

import { EmptyState } from "@bp/ui-web";
import Link from "next/link";
import { useApp } from "@/lib/app-state";

/**
 * SCR-CW-039: promotions are a business-model decision the handoff excludes from scope (CLAUDE.md),
 * so the prototype shows an honest empty state instead of invented offers (ADR-021).
 */
export default function PromotionsPage() {
  const { t } = useApp();
  return (
    <div className="stack">
      <h1>{t("promo.title")}</h1>
      <EmptyState
        title={t("promo.none")}
        body={t("promo.why")}
        testId="promo-empty"
        action={<Link href="/search">{t("promo.browse")}</Link>}
      />
    </div>
  );
}
