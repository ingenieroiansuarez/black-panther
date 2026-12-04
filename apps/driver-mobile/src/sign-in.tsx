import { isApiError, listSignInMethods, signInWithDemoAccount } from "@bp/api-client";
import type { Me, SignInMethod } from "@bp/contracts";
import { catalogs, createTranslator, defaultLocale, isLocale, type Locale, type MessageKey } from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, TextField, theme } from "@bp/ui-mobile";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { DRIVER_IDS } from "./state";

const { color, spacing, typography } = theme;

const storedLocale = (): Locale => {
  try {
    const l = globalThis.localStorage?.getItem("bp.locale");
    return isLocale(l) ? l : defaultLocale;
  } catch {
    return defaultLocale;
  }
};

/**
 * SCR-DR-001 sign-in to the API (ADR-028, ADR-029): only what the API's sign-in provider offers. With
 * the development provider that is the demo driver accounts; Google and an emailed code arrive with
 * the sign-in service.
 */
export function DriverSignIn({
  baseUrl,
  ended,
  onSignedIn,
}: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (token: string, me: Me, accessCode?: string) => void;
}) {
  const [locale, setLocale] = useState<Locale>(storedLocale);
  const t = useMemo(() => createTranslator(locale), [locale]);
  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = locale;
  }, [locale]);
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
  const accounts = (methods ?? [])
    .filter((m) => m.provider === "dev")
    .flatMap((m) => m.accounts)
    .filter((a) => DRIVER_IDS.includes(a.userId));
  // A public demo asks for its access code before any account (ADR-030).
  const needsCode = (methods ?? []).some((m) => m.provider === "dev" && m.accessCodeRequired);
  const [code, setCode] = useState("");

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
    <View style={st.root} testID="sign-in">
      <StatusBar style="light" />
      <Text style={st.banner}>{t("app.simulationBanner")}</Text>
      <ScrollView contentContainerStyle={st.content}>
        <Text style={st.brand}>{t("ops.app.driver")}</Text>
        <Text style={st.h1} accessibilityRole="header">
          {t("signin.title")}
        </Text>
        <Text style={st.p}>{t("signin.leadOps")}</Text>
        {ended ? (
          <View accessibilityLiveRegion="polite" testID="sign-in-ended">
            <Text style={st.notice}>{t("signin.ended")}</Text>
          </View>
        ) : null}
        {loadFailed ? (
          <View accessibilityRole="alert" testID="sign-in-unreachable">
            <EmptyState
              title={t("common.error.title")}
              body={t("signin.unreachable")}
              action={<Button variant="secondary" label={t("common.retry")} onPress={load} />}
            />
          </View>
        ) : !methods ? (
          <LoadingSkeleton label={t("common.loading")} lines={2} />
        ) : !accounts.length ? (
          <View testID="sign-in-none">
            <EmptyState
              title={t("signin.none")}
              body={methods.length ? t("signin.noAccount") : t("signin.noneBody")}
            />
          </View>
        ) : (
          <View style={st.accounts}>
            <Text style={st.h2} accessibilityRole="header">
              {t("signin.demoAccounts")}
            </Text>
            {needsCode ? (
              <TextField
                label={t("signin.accessCode")}
                hint={t("signin.accessCodeHint")}
                value={code}
                onChangeText={setCode}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                testID="sign-in-code"
              />
            ) : null}
            {accounts.map((a) => (
              <Button
                key={a.userId}
                label={t("signin.continueAs", { name: a.name })}
                loading={busy === a.userId}
                loadingLabel={t("signin.signingIn")}
                disabled={busy !== null}
                onPress={() => void choose(a.userId)}
                testID={`sign-in-as-${a.userId}`}
              />
            ))}
          </View>
        )}
        {failed ? (
          <View accessibilityRole="alert" testID="sign-in-error">
            <Text style={st.error}>{failed}</Text>
          </View>
        ) : null}
        <Text style={st.muted}>{t("signin.demoNotice")}</Text>
        <Button
          variant="tertiary"
          label={t("driver.languageSwitch", { language: locale === "en" ? "Español" : "English" })}
          onPress={() => {
            const l: Locale = locale === "en" ? "es" : "en";
            setLocale(l);
            try {
              globalThis.localStorage?.setItem("bp.locale", l);
            } catch {
              /* lasts while the app runs */
            }
          }}
          testID="sign-in-language"
        />
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg.canvas, paddingTop: spacing(10) },
  banner: {
    color: color.text.onBrand,
    backgroundColor: color.brand.gold,
    textAlign: "center",
    fontSize: typography.size.xs,
    paddingVertical: spacing(1),
  },
  content: { padding: spacing(4), gap: spacing(3) },
  brand: { color: color.brand.pink, fontSize: typography.size.lg, fontWeight: "700" },
  h1: { color: color.text.primary, fontSize: typography.size.xl, fontWeight: "700" },
  h2: { color: color.text.primary, fontSize: typography.size.lg, fontWeight: "700" },
  p: { color: color.text.primary, fontSize: typography.size.md },
  muted: { color: color.text.secondary, fontSize: typography.size.sm },
  notice: { color: color.status.warning, fontSize: typography.size.md },
  error: { color: color.status.danger, fontSize: typography.size.md },
  accounts: { gap: spacing(2) },
});
