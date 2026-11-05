"use client";

import { PantherMark } from "@bp/ui-web";
import Link from "next/link";
import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { catalog, itemsByKind } from "@/lib/fixtures";

export default function HomePage() {
  const { t } = useApp();
  const entries = [
    { href: "/delivery", key: "delivery", className: "" },
    { href: "/services", key: "services", className: "" },
    { href: "/events", key: "events", className: "" },
    { href: "/ai", key: "ai", className: "entry--ai" },
  ] as const;

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div>
          <p className="hero__eyebrow">{t("home.greeting")}</p>
          <h1 id="hero-title">{t("home.heroTitle")}</h1>
          <p>{t("home.heroBody")}</p>
        </div>
        <div className="hero__art">
          <PantherMark label={t("mascot.placeholderAlt")} size={140} mood="idle" />
        </div>
      </section>

      <ul className="entries" data-testid="entry-points">
        {entries.map((e) => (
          <li key={e.key}>
            <Link href={e.href} className={`entry ${e.className}`} data-testid={`entry-${e.key}`}>
              <span className="entry__title">{t(`home.entry.${e.key}.title`)}</span>
              <span className="entry__body">{t(`home.entry.${e.key}.body`)}</span>
            </Link>
          </li>
        ))}
      </ul>

      <h2 className="section-title">{t("home.featured")}</h2>
      <CatalogGrid items={catalog.filter((i) => i.kind === "PRODUCT").slice(0, 4)} testId="featured" />

      <h2 className="section-title">{t("home.recommendedServices")}</h2>
      <CatalogGrid items={itemsByKind("SERVICE")} testId="services-preview" />
    </>
  );
}
