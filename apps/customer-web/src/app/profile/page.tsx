"use client";

import { ACTOR, ACTORS } from "@bp/api-client";
import { locales, type Locale } from "@bp/i18n";
import { Button, StatusBadge } from "@bp/ui-web";
import Link from "next/link";
import { useId, useState } from "react";
import { useApp } from "@/lib/app-state";

/** Local demo apps for the role switcher. Only meaningful in local development (ADR-021). */
const DEMO_APPS = [
  { key: "partners", url: "http://localhost:3001", actor: ACTOR.partnerHarbor },
  { key: "professionals", url: "http://localhost:3002", actor: ACTOR.bartender1 },
  { key: "admin", url: "http://localhost:3003", actor: ACTOR.orgAdmin },
] as const;

/**
 * SCR-CW-036 profile and SCR-CW-041 role switcher. Identity is a fictional demo actor; sign-in is
 * simulated (docs/12), so there is nothing to edit that would identify a real person.
 */
export default function ProfilePage() {
  const { t, locale, setLocale, sharedUrl, account, signOut } = useApp();
  const me = ACTORS.find((a) => a.id === ACTOR.customerA)!;
  const langId = useId();
  const [leaving, setLeaving] = useState(false);
  // The other apps reach the API in M6.6c; until then a link only carries a simulator along.
  const join = sharedUrl && !account ? `?sim=${encodeURIComponent(sharedUrl)}` : "";
  return (
    <div className="stack" data-testid="profile">
      <h1>{t("profile.title")}</h1>
      <section className="panel" aria-labelledby="me">
        <h2 id="me">{account?.name ?? me.name}</h2>
        {account ? (
          <>
            <p className="notice" data-testid="profile-signed-in">
              {t("profile.signedInAs", { name: account.name })}
            </p>
            <Button
              variant="secondary"
              loading={leaving}
              loadingLabel={t("profile.signingOut")}
              onClick={() => {
                setLeaving(true);
                void signOut();
              }}
              data-testid="sign-out"
            >
              {t("profile.signOut")}
            </Button>
          </>
        ) : (
          <p className="notice">{t("profile.demoIdentity")}</p>
        )}
        <div className="bp-field">
          <label className="bp-field__label" htmlFor={langId}>
            {t("profile.language")}
          </label>
          <select
            id={langId}
            className="bp-field__input"
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
            data-testid="profile-language"
          >
            {locales.map((l) => (
              <option key={l} value={l}>
                {t(`profile.lang.${l}`)}
              </option>
            ))}
          </select>
        </div>
      </section>
      <nav className="panel" aria-labelledby="acct">
        <h2 id="acct">{t("profile.account")}</h2>
        <ul className="link-list">
          <li>
            <Link href="/addresses">{t("addresses.title")}</Link>
          </li>
          <li>
            <Link href="/wallet">{t("wallet.title")}</Link>
          </li>
          <li>
            <Link href="/notifications">{t("notify.title")}</Link>
          </li>
          <li>
            <Link href="/promotions">{t("promo.title")}</Link>
          </li>
          <li>
            <Link href="/support">{t("support.title")}</Link>
          </li>
        </ul>
      </nav>
      <section className="panel" aria-labelledby="roles" data-testid="role-switcher">
        <h2 id="roles">{t("profile.roles")}</h2>
        <p>
          <StatusBadge tone="brand" label={t("profile.role.CUSTOMER")} /> {t("profile.activeRole")}
        </p>
        <p className="notice">{t("profile.otherRoles")}</p>
        {account ? <p className="muted">{t("profile.apiOtherApps")}</p> : null}
        <ul className="link-list">
          {DEMO_APPS.map((a) => (
            <li key={a.key}>
              <a href={`${a.url}/${join}`} rel="noreferrer">
                {t(`profile.app.${a.key}`, { name: ACTORS.find((x) => x.id === a.actor)?.name ?? "" })}
              </a>
            </li>
          ))}
        </ul>
        {sharedUrl === null && !account ? <p className="muted">{t("profile.notShared")}</p> : null}
      </section>
    </div>
  );
}
