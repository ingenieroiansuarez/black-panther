"use client";

import { itemCount } from "@bp/domain";
import { locales, type Locale } from "@bp/i18n";
import { PantherMark } from "@bp/ui-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useApp } from "@/lib/app-state";
import { SimPanel } from "./sim-panel";

export function Shell({ children }: { children: ReactNode }) {
  const { t, locale, setLocale, cart, toast } = useApp();
  const pathname = usePathname();
  const count = cart ? itemCount(cart) : 0;
  const nav = [
    { href: "/delivery", label: t("nav.delivery") },
    { href: "/services", label: t("nav.services") },
    { href: "/events", label: t("nav.events") },
    { href: "/ai", label: t("nav.ai") },
    { href: "/orders", label: t("nav.orders") },
    { href: "/support", label: t("nav.support") },
  ];
  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      <p className="sim-banner" role="note">
        {t("app.simulationBanner")}
      </p>
      <header className="topbar">
        <Link href="/" className="brand" aria-label={t("nav.home")}>
          <PantherMark label="" size={36} />
          <span className="brand__name">{t("app.name")}</span>
        </Link>
        <nav aria-label={t("nav.mainLabel")} className="topnav">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={pathname === n.href || pathname.startsWith(`${n.href}/`) ? "page" : undefined}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="topbar__end">
          <label className="lang">
            <span className="bp-visually-hidden">{t("nav.language")}</span>
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              data-testid="locale-select"
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <Link
            href="/cart"
            className="cart-link"
            aria-label={t("nav.cartWithCount", { count })}
            data-testid="cart-link"
          >
            <span aria-hidden="true">🛒</span>
            <span className="cart-link__count" aria-hidden="true" data-testid="cart-count">
              {count}
            </span>
          </Link>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <SimPanel />
      <div className="toast-region" role="status" aria-live="polite" data-testid="toast">
        {toast ? <div className="toast">{toast}</div> : null}
      </div>
    </>
  );
}
