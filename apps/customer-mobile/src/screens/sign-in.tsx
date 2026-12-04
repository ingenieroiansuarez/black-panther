import { isApiError, listSignInMethods, signInWithDemoAccount } from "@bp/api-client";
import type { SessionGrant, SignInMethod } from "@bp/contracts";
import {
  catalogs,
  createTranslator,
  defaultLocale,
  isLocale,
  locales,
  type Locale,
  type MessageKey,
} from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, TextField, theme } from "@bp/ui-mobile";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useAsync } from "../state";
import { H1, H2, Notice, P, Panel, Radio, Screen } from "../ui";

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
 * CM-001 sign-in to the API (ADR-028): only what the API's sign-in provider can do now. With the
 * development provider that is the demo customer accounts; Google and an emailed code arrive with the
 * sign-in service, and until then the screen says so instead of showing buttons that would not work.
 */
export function SignInScreen({
  baseUrl,
  ended,
  onSignedIn,
}: {
  baseUrl: string;
  ended: boolean;
  onSignedIn: (g: SessionGrant, accessCode?: string) => void;
}) {
  const [locale, setLocale] = useState<Locale>(storedLocale);
  const t = useMemo(() => createTranslator(locale), [locale]);
  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = locale;
  }, [locale]);
  const methods = useAsync<SignInMethod[]>(() => listSignInMethods(baseUrl), [baseUrl]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const accounts = (methods.data ?? [])
    .filter((m) => m.provider === "dev")
    .flatMap((m) => m.accounts)
    .filter((a) => a.role === "CUSTOMER");
  // A public demo asks for its access code before any account (ADR-030).
  const needsCode = (methods.data ?? []).some((m) => m.provider === "dev" && m.accessCodeRequired);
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
      onSignedIn(g, needsCode ? accessCode : undefined);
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
      <Screen>
        <Text style={st.brand}>{t("app.name")}</Text>
        <H1>{t("signin.title")}</H1>
        <P>{t("signin.lead")}</P>
        {ended ? (
          <View accessibilityLiveRegion="polite" testID="sign-in-ended">
            <Notice>{t("signin.ended")}</Notice>
          </View>
        ) : null}
        {methods.loading ? (
          <LoadingSkeleton label={t("common.loading")} lines={2} />
        ) : methods.error ? (
          <View accessibilityRole="alert" testID="sign-in-unreachable">
            <EmptyState
              title={t("common.error.title")}
              body={t("signin.unreachable")}
              action={<Button variant="secondary" label={t("common.retry")} onPress={methods.reload} />}
            />
          </View>
        ) : !methods.data?.length || !accounts.length ? (
          <View testID="sign-in-none">
            <EmptyState
              title={t("signin.none")}
              body={methods.data?.length ? t("signin.noCustomer") : t("signin.noneBody")}
            />
          </View>
        ) : (
          <Panel>
            <H2>{t("signin.demoAccounts")}</H2>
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
          </Panel>
        )}
        {failed ? (
          <View accessibilityRole="alert" testID="sign-in-error">
            <Text style={st.error}>{failed}</Text>
          </View>
        ) : null}
        <Notice>{t("signin.demoNotice")}</Notice>
        <P>{t("profile.language")}</P>
        {locales.map((l) => (
          <Radio
            key={l}
            label={t(`profile.lang.${l}`)}
            checked={locale === l}
            onPress={() => {
              setLocale(l);
              try {
                globalThis.localStorage?.setItem("bp.locale", l);
              } catch {
                /* the choice lasts while the app runs */
              }
            }}
            testID={`sign-in-lang-${l}`}
          />
        ))}
      </Screen>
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
  brand: {
    color: color.brand.pink,
    fontSize: typography.size.lg,
    fontWeight: "700",
    marginBottom: spacing(2),
  },
  error: { color: color.status.danger, fontSize: typography.size.md, marginVertical: spacing(2) },
});
