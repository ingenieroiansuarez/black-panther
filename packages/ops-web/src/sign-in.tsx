"use client";

import { isApiError, listSignInMethods, signInWithDemoAccount } from "@bp/api-client";
import type { Me, SignInMethod } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
  defaultLocale,
  isLocale,
  locales,
  type Locale,
  type MessageKey,
} from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, PantherMark } from "@bp/ui-web";
import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * A portal's sign-in to the API (ADR-028, ADR-029). It offers only what the API's sign-in provider can
 * do now: with the development provider, the demo accounts of the people who use this portal. Google
 * and an emailed code join the same screen when the sign-in service is connected.
 */
export function OpsSignIn({
  baseUrl,
  ended,
  onSignedIn,
  titleKey,
  actorIds,
}: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (token: string, me: Me, accessCode?: string) => void;
  titleKey: MessageKey;
  actorIds: readonly string[];
}) {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  useEffect(() => {
    try {
      const l = localStorage.getItem("bp.locale");
      if (isLocale(l)) setLocale(l);
    } catch {
      /* default language */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const t = useMemo(() => createTranslator(locale), [locale]);
  const [methods, setMethods] = useState<SignInMethod[] | undefined>();
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(() => {
    setLoadFailed(false);
    setMethods(undefined);
    listSignInMethods(baseUrl).then(setMethods, () => setLoadFailed(true));
  }, [baseUrl]);
  useEffect(load, [load]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // A public demo asks for its shared access code first (ADR-030).
  const needsCode = (methods ?? []).some((m) => m.provider === "dev" && m.accessCodeRequired);
  const [code, setCode] = useState("");
  const accounts = (methods ?? [])
    .filter((m) => m.provider === "dev")
    .flatMap((m) => m.accounts)
    .filter((a) => actorIds.includes(a.userId));

  const choose = async (userId: string) => {
    const accessCode = code.trim();
    if (needsCode && !accessCode) {
      setFailed(t("signin.accessCodeMissing"));
      return;
    }
    setBusy(userId);
    setFailed(null);
    try {
      const g = await signInWithDemoAccount(baseUrl, userId, needsCode ? { accessCode } : {});
      onSignedIn(g.token, g.me, needsCode ? accessCode : undefined);
    } catch (e) {
      const key = isApiError(e) ? `error.${e.code}` : "";
      setFailed(
        needsCode && isApiError(e) && e.code === "AUTH_REQUIRED"
          ? t("signin.accessCodeWrong")
          : key in catalogs.en
            ? t(key as MessageKey)
            : t("error.generic")
      );
      setBusy(null);
    }
  };

  return (
    <>
      <p className="sim-banner" role="note">
        {t("app.simulationBanner")}
      </p>
      <main id="main" className="ops-signin" data-testid="sign-in">
        <div className="ops-signin__card">
          <PantherMark label="" size={56} />
          <h1>{t("signin.title")}</h1>
          <p className="ops-muted">
            {t("app.name")} · {t(titleKey)}
          </p>
          <p>{t("signin.leadOps")}</p>
          {ended ? (
            <p className="notice" role="status" data-testid="sign-in-ended">
              {t("signin.ended")}
            </p>
          ) : null}
          {loadFailed ? (
            <div className="ops-error" role="alert" data-testid="sign-in-unreachable">
              <p>{t("signin.unreachable")}</p>
              <Button variant="secondary" onClick={load}>
                {t("common.retry")}
              </Button>
            </div>
          ) : !methods ? (
            <LoadingSkeleton label={t("common.loading")} lines={2} />
          ) : !accounts.length ? (
            <EmptyState
              title={t("signin.none")}
              body={methods.length ? t("signin.noAccount") : t("signin.noneBody")}
              testId="sign-in-none"
            />
          ) : (
            <section aria-labelledby="demo-accounts" className="ops-signin__accounts">
              <h2 id="demo-accounts">{t("signin.demoAccounts")}</h2>
              {needsCode ? (
                <label className="ops-field">
                  <span>{t("signin.accessCode")}</span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    aria-describedby="access-code-hint"
                    data-testid="sign-in-code"
                  />
                  <small id="access-code-hint" className="ops-muted">
                    {t("signin.accessCodeHint")}
                  </small>
                </label>
              ) : null}
              {accounts.map((a) => (
                <Button
                  key={a.userId}
                  fullWidth
                  loading={busy === a.userId}
                  loadingLabel={t("signin.signingIn")}
                  disabled={busy !== null}
                  onClick={() => void choose(a.userId)}
                  data-testid={`sign-in-as-${a.userId}`}
                >
                  {t("signin.continueAsRole", { name: a.name, role: t(`role.${a.role}`) })}
                </Button>
              ))}
            </section>
          )}
          {failed ? (
            <p className="form-error" role="alert" data-testid="sign-in-error">
              {failed}
            </p>
          ) : null}
          <p className="ops-muted">{t("signin.demoNotice")}</p>
          <label className="ops-field ops-field--inline">
            <span>{t("profile.language")}</span>
            <select
              value={locale}
              onChange={(e) => {
                const l = e.target.value;
                if (!isLocale(l)) return;
                setLocale(l);
                try {
                  localStorage.setItem("bp.locale", l);
                } catch {
                  /* lasts until reload */
                }
              }}
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {t(`profile.lang.${l}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </main>
    </>
  );
}
