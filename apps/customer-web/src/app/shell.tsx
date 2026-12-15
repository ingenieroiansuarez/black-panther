"use client";

import { itemCount } from "@bp/domain";
import { locales, type Locale } from "@bp/i18n";
import { Icon, PantherMark, type IconName } from "@bp/ui-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useApp } from "@/lib/app-state";
import { useAsync } from "@/lib/use-async";
import { SimPanel } from "./sim-panel";

export function Shell({ children }: { children: ReactNode }) {
  const { api, t, locale, setLocale, cart, toast, live } = useApp();
  const pathname = usePathname();
  // Refetched on navigation too, so marking notifications read updates the badge.
  const feed = useAsync(() => api.listNotifications(), [api, live, pathname]);
  const unread = feed.data?.unread ?? 0;
  const count = cart ? itemCount(cart) : 0;
  const nav: { href: string; label: string; icon: IconName }[] = [
    { href: "/delivery", label: t("nav.delivery"), icon: "bottle" },
    { href: "/services", label: t("nav.services"), icon: "cocktail" },
    { href: "/events", label: t("nav.events"), icon: "sparkle" },
    { href: "/ai", label: t("nav.ai"), icon: "chat" },
    { href: "/orders", label: t("nav.orders"), icon: "receipt" },
    { href: "/support", label: t("nav.support"), icon: "help" },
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
              <Icon name={n.icon} className="topnav__icon" />
              <span>{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="topbar__end">
          <Link href="/search" className="icon-link" aria-label={t("search.title")} data-testid="search-link">
            <Icon name="search" />
          </Link>
          <Link
            href="/notifications"
            className="icon-link"
            aria-label={t("notify.withCount", { count: unread })}
            data-testid="notify-link"
          >
            <Icon name="bell" />
            {unread ? (
              <span className="cart-link__count" aria-hidden="true" data-testid="notify-count">
                {unread}
              </span>
            ) : null}
          </Link>
          <Link
            href="/profile"
            className="icon-link"
            aria-label={t("profile.title")}
            data-testid="profile-link"
          >
            <Icon name="user" />
          </Link>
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
            <Icon name="cart" />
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
