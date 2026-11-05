"use client";

import { ProductCard } from "@bp/ui-web";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApp } from "@/lib/app-state";
import { ErrorState, GridSkeleton, usePriceLabel, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

export default function EventsPage() {
  const { api, t, errorText } = useApp();
  const router = useRouter();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const { data, error, loading, reload } = useAsync(() => api.listCatalog(["PACKAGE"]), [api]);
  return (
    <>
      <h1>{t("events.title")}</h1>
      <p className="lede">{t("events.body")}</p>
      <p className="row-links">
        <Link href="/events/new" data-testid="event-scratch">
          {t("events.startScratch")}
        </Link>
        <Link href="/ai">{t("events.orAskAI")}</Link>
      </p>
      {loading && !data ? (
        <GridSkeleton count={2} />
      ) : error ? (
        <ErrorState message={errorText(error)} onRetry={reload} />
      ) : (
        <div className="grid" data-testid="events-grid">
          {(data ?? []).map((p) => (
            <ProductCard
              key={p.id}
              testId={`item-${p.id}`}
              title={p.title}
              priceLabel={priceLabel(p)}
              providerLabel={t("catalog.provider", { provider: providerName(p.providerId) })}
              kindLabel={t("catalog.kind.PACKAGE")}
              actionLabel={t("catalog.customize")}
              actionAccessibleLabel={`${t("catalog.customize")}: ${p.title}`}
              onAction={() => router.push(`/events/new?package=${p.id}`)}
            />
          ))}
        </div>
      )}
    </>
  );
}
