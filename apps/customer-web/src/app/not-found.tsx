"use client";

import { Icon } from "@bp/ui-web";
import Link from "next/link";
import { useApp } from "@/lib/app-state";

export default function NotFound() {
  const { t } = useApp();
  return (
    <section className="lost" aria-labelledby="lost-title" data-testid="not-found">
      <p className="lost__code bp-neon-text" aria-hidden="true">
        {t("notFound.code")}
      </p>
      <h1 id="lost-title" className="lost__title">
        {t("notFound.title")}
      </h1>
      <p className="lede">{t("notFound.body")}</p>
      <Link href="/" className="bp-btn bp-btn--primary bp-btn--lg">
        {t("notFound.home")}
        <Icon name="arrowRight" />
      </Link>
    </section>
  );
}
