"use client";

import { isApiError, listSignInMethods, signInWithDemoAccount } from "@bp/api-client";
import type { SessionGrant, SignInMethod } from "@bp/contracts";
import { catalogs, createTranslator, defaultLocale, isLocale, type Locale, type MessageKey } from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, PantherMark, TextField } from "@bp/ui-web";
import { useEffect, useMemo, useState } from "react";
import { useAsync } from "@/lib/use-async";

const storedLocale = (): Locale => {
  try {
    const l = localStorage.getItem("bp.locale");
    return isLocale(l) ? l : defaultLocale;
  } catch {
    return defaultLocale;
  }
};

/**
 * Sign-in to the API (SCR-CW-001, ADR-028). It offers only what the API's sign-in provider can do
 * now: with the development provider, the demo customer accounts. Google and an emailed code join
 * this screen when the sign-in service is connected; until then it says so instead of showing
 * buttons that would not work.
 */
export function SignIn({
  baseUrl,
  ended,
  onSignedIn,
}: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (g: SessionGrant) => void;
}) {
  const [locale, setLocale] = useState<Locale>(defaultLocale);
  useEffect(() => setLocale(storedLocale()), []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const t = useMemo(() => createTranslator(locale), [locale]);
  const methods = useAsync<SignInMethod[]>(() => listSignInMethods(baseUrl), [baseUrl]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // A public demo asks for its shared access code first (ADR-030).
  const needsCode = (methods.data ?? []).some((m) => m.provider === "dev" && m.accessCodeRequired);
  const [code, setCode] = useState("");

  const accounts = (methods.data ?? [])
    .filter((m) => m.provider === "dev")
    .flatMap((m) => m.accounts)
    .filter((a) => a.role === "CUSTOMER");

  const errorText = (e: unknown) => {
    if (needsCode && isApiError(e) && e.code === "AUTH_REQUIRED") return t("signin.accessCodeWrong");
    const key = isApiError(e) ? `error.${e.code}` : "";
    return key in catalogs.en ? t(key as MessageKey) : t("error.generic");
  };

  const choose = async (userId: string) => {
    const accessCode = code.trim();
    if (needsCode && !accessCode) {
      setFailed(t("signin.accessCodeMissing"));
      return;
    }
    setBusy(userId);
    setFailed(null);
    try {
      onSignedIn(await signInWithDemoAccount(baseUrl, userId, needsCode ? { accessCode } : {}));
    } catch (e) {
      setFailed(errorText(e));
      setBusy(null);
    }
  };

  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      <p className="sim-banner" role="note">
        {t("app.simulationBanner")}
      </p>
      <main id="main" className="signin" data-testid="sign-in">
        <div className="signin__card panel stack">
          <PantherMark label="" size={64} />
          <h1>{t("signin.title")}</h1>
          <p>{t("signin.lead")}</p>
          {ended ? (
            <p className="notice" role="status" data-testid="sign-in-ended">
              {t("signin.ended")}
            </p>
          ) : null}
          {methods.loading ? (
            <LoadingSkeleton label={t("common.loading")} lines={2} />
          ) : methods.error ? (
            <div className="panel panel--danger" role="alert" data-testid="sign-in-unreachable">
              <p>{t("signin.unreachable")}</p>
              <Button variant="secondary" onClick={methods.reload}>
                {t("common.retry")}
              </Button>
            </div>
          ) : !methods.data?.length ? (
            <EmptyState title={t("signin.none")} body={t("signin.noneBody")} testId="sign-in-none" />
          ) : !accounts.length ? (
            <EmptyState title={t("signin.none")} body={t("signin.noCustomer")} testId="sign-in-none" />
          ) : (
            <section className="stack" aria-labelledby="demo-accounts">
              <h2 id="demo-accounts">{t("signin.demoAccounts")}</h2>
              {needsCode ? (
                <TextField
                  label={t("signin.accessCode")}
                  hint={t("signin.accessCodeHint")}
                  type="password"
                  autoComplete="off"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  data-testid="sign-in-code"
                />
              ) : null}
              {accounts.map((a) => (
                <Button
                  key={a.userId}
                  fullWidth
                  size="lg"
                  loading={busy === a.userId}
                  loadingLabel={t("signin.signingIn")}
                  disabled={busy !== null}
                  onClick={() => void choose(a.userId)}
                  data-testid={`sign-in-as-${a.userId}`}
                >
                  {t("signin.continueAs", { name: a.name })}
                </Button>
              ))}
            </section>
          )}
          {failed ? (
            <p className="form-error" role="alert" data-testid="sign-in-error">
              {failed}
            </p>
          ) : null}
          <p className="muted">{t("signin.demoNotice")}</p>
          <label className="signin__lang">
            <span>{t("profile.language")}</span>{" "}
            <select
              className="bp-field__input"
              value={locale}
              onChange={(e) => {
                const l = e.target.value;
                if (!isLocale(l)) return;
                setLocale(l);
                try {
                  localStorage.setItem("bp.locale", l);
                } catch {
                  /* the choice lasts until reload */
                }
              }}
            >
              {(Object.keys(catalogs) as Locale[]).map((l) => (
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
