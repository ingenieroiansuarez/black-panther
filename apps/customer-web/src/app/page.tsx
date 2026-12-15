"use client";

import { greetingKey } from "@bp/i18n";
import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useApp } from "@/lib/app-state";
import { CatalogGrid } from "@/lib/catalog-view";
import { HeroBottle } from "./hero-bottle";

export default function HomePage() {
  const { t } = useApp();
  // The hour is the visitor's, so it is only known after hydration.
  const [hour, setHour] = useState<number | null>(null);
  useEffect(() => setHour(new Date().getHours()), []);
  const heroRef = useRef<HTMLElement>(null);
  // Depth: the bottle and glow drift toward the pointer (CSS ignores it under reduced motion).
  const onHeroPointer = (e: PointerEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--px", ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    el.style.setProperty("--py", ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  const entries = [
    { href: "/delivery", key: "delivery", className: "" },
    { href: "/services", key: "services", className: "" },
    { href: "/events", key: "events", className: "" },
    { href: "/ai", key: "ai", className: "entry--ai" },
  ] as const;

  return (
    <>
      <section className="hero" aria-labelledby="hero-title" ref={heroRef} onPointerMove={onHeroPointer}>
        <div className="hero__stage" aria-hidden="true">
          <span className="hero__glow" />
          <span className="hero__mega bp-display">
            <span className="bp-reveal-mask">
              <span className="bp-reveal">{t("home.heroMega1")}</span>
            </span>
          </span>
          <HeroBottle />
          <span className="hero__mega hero__mega--front bp-display bp-neon-text">
            <span className="bp-reveal-mask">
              <span className="bp-reveal" style={{ animationDelay: "120ms" }}>
                {t("home.heroMega2")}
              </span>
            </span>
          </span>
        </div>
        <div className="hero__copy">
          <p className="hero__eyebrow">{t(hour === null ? "home.greeting" : greetingKey(hour))}</p>
          <h1 id="hero-title">{t("home.heroTitle")}</h1>
          <p>{t("home.heroBody")}</p>
          <div className="hero__actions">
            <Link href="/delivery" className="bp-btn bp-btn--primary bp-btn--lg">
              {t("home.entry.delivery.title")}
            </Link>
            <Link href="/events" className="bp-btn bp-btn--secondary bp-btn--lg">
              {t("home.entry.events.title")}
            </Link>
          </div>
        </div>
      </section>

      <div className="ticker" aria-hidden="true">
        <div className="ticker__track">
          <span>{t("home.ticker")}</span>
          <span>{t("home.ticker")}</span>
        </div>
      </div>

      <ul className="entries" data-testid="entry-points">
        {entries.map((e, i) => (
          <li key={e.key}>
            <Link href={e.href} className={`entry ${e.className}`} data-testid={`entry-${e.key}`}>
              <span className="entry__num" aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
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
