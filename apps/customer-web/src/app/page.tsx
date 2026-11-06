"use client";

import { greetingKey } from "@bp/i18n";
import { PantherMark } from "@bp/ui-web";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";

export default function HomePage() {
  const { t } = useApp();
  // The hour is the visitor's, so it is only known after hydration.
  const [hour, setHour] = useState<number | null>(null);
  useEffect(() => setHour(new Date().getHours()), []);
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
          <p className="hero__eyebrow">{t(hour === null ? "home.greeting" : greetingKey(hour))}</p>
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
      <CatalogGrid kinds={["PRODUCT"]} limit={4} testId="featured" />

      <h2 className="section-title">{t("home.recommendedServices")}</h2>
      <CatalogGrid kinds={["SERVICE"]} testId="services-preview" />
    </>
  );
}
