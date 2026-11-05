"use client";

import { LoadingSkeleton, PantherMark, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApp } from "@/lib/app-state";
import { CatalogGrid, ErrorState } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-008: a partner's or professional's profile with what they offer. All profiles are fictional. */
export default function ProviderPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, errorText } = useApp();
  const providers = useAsync(() => api.listProviders(), [api]);
  if (providers.loading && !providers.data) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  if (providers.error) return <ErrorState message={errorText(providers.error)} onRetry={providers.reload} />;
  const p = providers.data?.find((x) => x.id === id);
  if (!p) return <ErrorState message={t("provider.notFound")} />;
  return (
    <article className="stack" data-testid="provider-profile">
      <div className="provider-head">
        <PantherMark label="" size={64} />
        <div>
          <h1>{p.name}</h1>
          <StatusBadge
            tone="info"
            label={p.confirmationMode === "AUTO" ? t("provider.instant") : t("provider.manual")}
          />
        </div>
      </div>
      <p className="notice">{t("provider.fictional")}</p>
      <h2>{t("provider.offers")}</h2>
      <CatalogGrid
        kinds={["PRODUCT", "SERVICE", "RENTAL", "PACKAGE"]}
        filter={(c) => c.providerId === p.id}
        emptyTitle={t("search.empty")}
        testId="provider-items"
      />
      <p>
        <Link href="/search">{t("search.title")}</Link>
      </p>
    </article>
  );
}
