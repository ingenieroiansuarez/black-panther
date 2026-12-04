import { ACTOR, ACTORS } from "@bp/api-client";
import type { Notification } from "@bp/contracts";
import { locales, type MessageKey } from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, StatusBadge } from "@bp/ui-mobile";
import { useState } from "react";
import { Text, View } from "react-native";
import { useApp, useAsync, type Route } from "../state";
import { CardLink, ErrorState, H1, H2, Notice, P, Panel, Radio, Row, Screen, s } from "../ui";

/** CM-035 profile: fictional demo identity, language, and the account screens. */
export function AccountScreen() {
  const { t, locale, setLocale, navigate, account, signOut } = useApp();
  const [leaving, setLeaving] = useState(false);
  const me = ACTORS.find((a) => a.id === ACTOR.customerA)!;
  const links: Array<{ label: string; go: Route; id: string }> = [
    { label: t("wallet.title"), go: { name: "wallet" }, id: "account-wallet" },
    { label: t("notify.title"), go: { name: "notifications" }, id: "account-notifications" },
    { label: t("support.title"), go: { name: "support" }, id: "account-support" },
  ];
  return (
    <Screen testID="account">
      <H1>{t("profile.title")}</H1>
      <Panel>
        <H2>{account?.name ?? me.name}</H2>
        {account ? (
          <>
            <View testID="account-signed-in">
              <Notice>{t("profile.signedInAs", { name: account.name })}</Notice>
            </View>
            <Button
              variant="secondary"
              label={t("profile.signOut")}
              loading={leaving}
              loadingLabel={t("profile.signingOut")}
              onPress={() => {
                setLeaving(true);
                void signOut();
              }}
              testID="sign-out"
            />
          </>
        ) : (
          <Notice>{t("profile.demoIdentity")}</Notice>
        )}
        <Text style={s.p}>{t("profile.language")}</Text>
        {locales.map((l) => (
          <Radio
            key={l}
            label={t(`profile.lang.${l}`)}
            checked={locale === l}
            onPress={() => setLocale(l)}
            testID={`account-lang-${l}`}
          />
        ))}
      </Panel>
      <H2>{t("profile.account")}</H2>
      {links.map((x) => (
        <CardLink key={x.id} onPress={() => navigate(x.go)} testID={x.id}>
          <Text style={s.cardTitle}>{x.label}</Text>
        </CardLink>
      ))}
      <Panel testID="role-switcher">
        <H2>{t("profile.roles")}</H2>
        <Row>
          <StatusBadge tone="brand" label={t("profile.role.CUSTOMER")} />
          <P>{t("profile.activeRole")}</P>
        </Row>
        <Notice>{t("profile.otherRoles")}</Notice>
        <Notice>{t("profile.mobileRoles")}</Notice>
      </Panel>
    </Screen>
  );
}

/** CM-033: simulated credits and refunds. No real money is held or moved (docs/12). */
export function WalletScreen() {
  const { api, t, money, dateTime, errorText, live, navigate } = useApp();
  const w = useAsync(() => api.getWallet(), [api, live]);
  if (w.loading && !w.data) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  if (w.error || !w.data) return <ErrorState message={errorText(w.error)} onRetry={w.reload} />;
  return (
    <Screen testID="wallet">
      <H1>{t("wallet.title")}</H1>
      <Notice>{t("wallet.simulated")}</Notice>
      <Panel>
        <H2>{t("wallet.balance")}</H2>
        <Text style={s.strong} testID="wallet-balance">
          {money(w.data.balance.minorUnits)}
        </Text>
        <Notice>{t("wallet.howToUse")}</Notice>
      </Panel>
      <H2>{t("wallet.history")}</H2>
      {!w.data.entries.length ? (
        <EmptyState title={t("wallet.empty")} body={t("wallet.emptyBody")} />
      ) : (
        w.data.entries.map((e) => {
          const go: Route | null =
            e.source.type === "ORDER"
              ? { name: "order", id: e.source.id }
              : e.source.type === "TICKET"
                ? { name: "ticket", id: e.source.id }
                : null;
          return (
            <Panel key={e.id} testID="wallet-entry">
              <Row>
                <Text style={s.cardTitle}>
                  {e.kind === "DEBIT" ? "−" : e.kind === "CREDIT" ? "+" : ""}
                  {money(e.amount.minorUnits)}
                </Text>
                <StatusBadge
                  tone={e.kind === "CREDIT" ? "success" : e.kind === "DEBIT" ? "neutral" : "info"}
                  label={t(`wallet.kind.${e.kind}`)}
                />
              </Row>
              <P>{t(e.reasonKey as MessageKey)}</P>
              <Notice>{dateTime(e.at)}</Notice>
              {go ? (
                <Button
                  variant="tertiary"
                  label={e.source.type === "ORDER" ? t("wallet.viewOrder") : t("wallet.viewRequest")}
                  onPress={() => navigate(go)}
                />
              ) : null}
            </Panel>
          );
        })
      )}
    </Screen>
  );
}

/** Maps a notification's web path to a screen of this app. */
export function routeOf(n: Pick<Notification, "href">): Route | null {
  const [, section, id] = n.href.split("?")[0]!.split("/");
  if (section === "orders" && id) return { name: "order", id };
  if (section === "events" && id) return { name: "workspace", id };
  if (section === "support" && id) return { name: "ticket", id };
  if (section === "wallet") return { name: "wallet" };
  return null;
}

/** CM-034: what changed on your orders, events and requests, from the shared journal. */
export function NotificationsScreen() {
  const { api, t, dateTime, errorText, showToast, live, navigate } = useApp();
  const feed = useAsync(() => api.listNotifications(), [api, live]);
  const [busy, setBusy] = useState(false);
  if (feed.loading && !feed.data) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  if (feed.error || !feed.data) return <ErrorState message={errorText(feed.error)} onRetry={feed.reload} />;

  const markAll = async () => {
    const top = feed.data?.items[0]?.sequence;
    if (!top) return;
    setBusy(true);
    try {
      feed.setData(await api.markNotificationsRead(top));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="notifications">
      <H1>{t("notify.title")}</H1>
      {feed.data.unread ? (
        <Button
          variant="secondary"
          label={t("notify.markAll")}
          loading={busy}
          loadingLabel={t("common.loading")}
          onPress={() => void markAll()}
          testID="notify-read-all"
        />
      ) : null}
      {!feed.data.items.length ? (
        <EmptyState title={t("notify.empty")} body={t("notify.emptyBody")} />
      ) : (
        feed.data.items.map((n) => {
          const go = routeOf(n);
          const title = t(`notify.${n.type}` as MessageKey, n.params);
          const body = (
            <>
              <Row>
                <Text style={[s.p, !n.read && { fontWeight: "700" }]}>{title}</Text>
                {!n.read ? <StatusBadge tone="brand" label={t("notify.unread")} /> : null}
              </Row>
              <Notice>{dateTime(n.at)}</Notice>
            </>
          );
          return go ? (
            <CardLink key={n.id} onPress={() => navigate(go)} testID="notification" label={title}>
              {body}
            </CardLink>
          ) : (
            <View key={n.id} style={s.card} testID="notification">
              {body}
            </View>
          );
        })
      )}
    </Screen>
  );
}
