"use client";

import type { ItemKind } from "@bp/contracts";
import { foldForSearch } from "@bp/i18n";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useId, useState } from "react";
import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

const KINDS: ItemKind[] = ["PRODUCT", "SERVICE", "RENTAL", "PACKAGE"];

/** SCR-CW-002 global search and SCR-CW-003 category browse: one page, filters live in the URL. */
function Search() {
  const { api, t } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const providers = useAsync(() => api.listProviders(), [api]);
  const [q, setQ] = useState(params.get("q") ?? "");
  const kind = (params.get("kind") as ItemKind | null) ?? null;
  const provider = params.get("provider") ?? "";
  const ids = { q: useId(), provider: useId() };

  const go = (next: { q?: string; kind?: ItemKind | null; provider?: string }) => {
    const sp = new URLSearchParams(params.toString());
    const set = (k: string, v: string | null | undefined) => (v ? sp.set(k, v) : sp.delete(k));
    if ("q" in next) set("q", next.q?.trim());
    if ("kind" in next) set("kind", next.kind);
    if ("provider" in next) set("provider", next.provider);
    router.replace(`/search${sp.size ? `?${sp}` : ""}`);
  };

  const needle = foldForSearch((params.get("q") ?? "").trim());
  return (
    <>
      <h1>{t("search.title")}</h1>
      <form
        role="search"
        className="search-bar"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q });
        }}
      >
        <label htmlFor={ids.q} className="bp-visually-hidden">
          {t("search.label")}
        </label>
        <input
          id={ids.q}
          type="search"
          className="bp-field__input"
          value={q}
          placeholder={t("search.placeholder")}
          onChange={(e) => setQ(e.target.value)}
          data-testid="search-input"
        />
        <button type="submit" className="bp-btn bp-btn--primary bp-btn--md" data-testid="search-submit">
          {t("search.submit")}
        </button>
      </form>
      <div className="filters" role="group" aria-label={t("search.categories")}>
        <button
          type="button"
          className="chip"
          aria-pressed={kind === null}
          onClick={() => go({ kind: null })}
          data-testid="kind-all"
        >
          {t("search.all")}
        </button>
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="chip"
            aria-pressed={kind === k}
            onClick={() => go({ kind: k })}
            data-testid={`kind-${k}`}
          >
            {t(`catalog.kind.${k}`)}
          </button>
        ))}
        <label className="chip-select">
          <span>{t("search.provider")}</span>
          <select
            id={ids.provider}
            value={provider}
            onChange={(e) => go({ provider: e.target.value })}
            data-testid="provider-filter"
          >
            <option value="">{t("search.anyProvider")}</option>
            {(providers.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CatalogGrid
        kinds={kind ? [kind] : KINDS}
        testId="search-results"
        emptyTitle={t("search.empty")}
        filter={(c) =>
          (!provider || c.providerId === provider) &&
          (!needle || foldForSearch(`${c.title} ${c.description}`).includes(needle))
        }
      />
    </>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <Search />
    </Suspense>
  );
}
