import type { CustomerApi } from "@bp/api-client";
import { itemCount } from "@bp/domain";
import { theme, useWebFonts } from "@bp/ui-mobile";
import { StatusBar } from "expo-status-bar";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CatalogScreen, HomeScreen, ItemScreen } from "./screens/browse";
import { CartScreen, CheckoutScreen } from "./screens/cart";
import { AIScreen, EventsScreen, WizardScreen } from "./screens/events";
import { OrderScreen, OrdersScreen } from "./screens/orders";
import { AccountScreen, NotificationsScreen, WalletScreen } from "./screens/account";
import { SignInScreen } from "./screens/sign-in";
import { SupportScreen, TicketScreen } from "./screens/support";
import { WorkspaceScreen } from "./screens/workspace";
import { AppProvider, useApp, useAsync, type Route, type Tab } from "./state";

const { color, spacing, typography, minTapTarget, fonts } = theme;

function CurrentScreen() {
  const { route: r } = useApp();
  switch (r.name) {
    case "home":
      return <HomeScreen />;
    case "catalog":
      return <CatalogScreen kind={r.kind} />;
    case "item":
      return <ItemScreen key={r.id} id={r.id} />;
    case "cart":
      return <CartScreen />;
    case "checkout":
      return <CheckoutScreen key={r.id} id={r.id} />;
    case "orders":
      return <OrdersScreen />;
    case "order":
      return <OrderScreen key={r.id} id={r.id} />;
    case "events":
      return <EventsScreen />;
    case "wizard":
      return <WizardScreen key={`${r.packageId}-${r.draftId}`} packageId={r.packageId} draftId={r.draftId} />;
    case "ai":
      return <AIScreen />;
    case "workspace":
      return <WorkspaceScreen key={r.id} id={r.id} />;
    case "support":
      return <SupportScreen key={r.orderId ?? ""} orderId={r.orderId} />;
    case "ticket":
      return <TicketScreen key={r.id} id={r.id} />;
    case "account":
      return <AccountScreen />;
    case "wallet":
      return <WalletScreen />;
    case "notifications":
      return <NotificationsScreen />;
  }
}

const TAB_OF: Record<Route["name"], Tab> = {
  home: "home",
  ai: "home",
  catalog: "catalog",
  item: "catalog",
  events: "events",
  wizard: "events",
  orders: "orders",
  order: "orders",
  cart: "cart",
  checkout: "cart",
  workspace: "events",
  support: "orders",
  ticket: "orders",
  account: "home",
  wallet: "home",
  notifications: "home",
};

function Shell() {
  useWebFonts();
  const { api, t, route, canGoBack, back, reset, navigate, cart, toast, locale, setLocale, live } = useApp();
  const feed = useAsync(() => api.listNotifications(), [api, live, route]);
  const unread = feed.data?.unread ?? 0;
  const count = cart ? itemCount(cart) : 0;
  const active = TAB_OF[route.name];
  const tabs: Array<{ tab: Tab; label: string; a11y?: string; go: Route }> = [
    { tab: "home", label: t("nav.home"), go: { name: "home" } },
    { tab: "catalog", label: t("nav.delivery"), go: { name: "catalog", kind: "delivery" } },
    { tab: "events", label: t("nav.events"), go: { name: "events" } },
    { tab: "orders", label: t("nav.orders"), go: { name: "orders" } },
    {
      tab: "cart",
      label: `${t("nav.cart")} ${count}`,
      a11y: t("nav.cartWithCount", { count }),
      go: { name: "cart" },
    },
  ];
  return (
    <View style={st.root}>
      <StatusBar style="light" />
      <Text style={st.banner}>{t("app.simulationBanner")}</Text>
      <View style={st.header}>
        {canGoBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("wizard.back")}
            onPress={back}
            style={st.headerBtn}
            testID="back"
          >
            <Text style={st.headerText}>‹ {t("wizard.back")}</Text>
          </Pressable>
        ) : (
          <Text style={st.brand} accessibilityRole="header">
            {t("app.name")}
          </Text>
        )}
        <View style={st.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("notify.withCount", { count: unread })}
            onPress={() => navigate({ name: "notifications" })}
            style={st.headerBtn}
            testID="notify-link"
          >
            <Text style={st.headerText}>
              {"🔔"}
              {unread ? <Text testID="notify-count"> {unread}</Text> : null}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("profile.title")}
            onPress={() => navigate({ name: "account" })}
            style={st.headerBtn}
            testID="account-link"
          >
            <Text style={st.headerText}>{t("profile.title")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("nav.language")}
            accessibilityHint={locale === "en" ? "ES" : "EN"}
            onPress={() => setLocale(locale === "en" ? "es" : "en")}
            style={st.headerBtn}
            testID="language"
          >
            <Text style={st.headerText}>{locale === "en" ? "ES" : "EN"}</Text>
          </Pressable>
        </View>
      </View>
      <View style={st.body}>
        <CurrentScreen />
      </View>
      {toast ? (
        <View style={st.toast} accessibilityLiveRegion="polite" accessibilityRole="alert" testID="toast">
          <Text style={st.toastText}>{toast}</Text>
        </View>
      ) : null}
      <View style={st.tabs} accessibilityRole="tablist" accessibilityLabel={t("nav.mainLabel")}>
        {tabs.map((x) => (
          <Pressable
            key={x.tab}
            accessibilityRole="tab"
            accessibilityLabel={x.a11y ?? x.label}
            accessibilityState={{ selected: active === x.tab }}
            onPress={() => reset(x.go)}
            style={st.tab}
            testID={`tab-${x.tab}`}
          >
            <View style={[st.tabBar, active === x.tab && st.tabBarOn]} />
            <Text style={[st.tabText, active === x.tab && st.tabActive]}>{x.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function App({ api }: { api?: CustomerApi } = {}) {
  return (
    <AppProvider api={api} signIn={(p) => <SignInScreen {...p} />}>
      <Shell />
    </AppProvider>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg.canvas, paddingTop: spacing(10) },
  banner: {
    fontFamily: fonts.body,
    color: color.text.accent,
    backgroundColor: color.bg.raised,
    textAlign: "center",
    fontSize: typography.size.xs,
    paddingVertical: spacing(1),
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing(4),
    minHeight: minTapTarget + spacing(2),
  },
  brand: {
    fontFamily: fonts.display,
    color: color.text.primary,
    fontSize: 24,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: spacing(3) },
  headerBtn: { minHeight: minTapTarget, minWidth: minTapTarget, justifyContent: "center" },
  headerText: {
    fontFamily: fonts.body,
    color: color.text.primary,
    fontSize: typography.size.md,
    fontWeight: "700",
  },
  body: { flex: 1 },
  toast: {
    position: "absolute",
    left: spacing(4),
    right: spacing(4),
    bottom: 84,
    backgroundColor: color.bg.raised,
    borderColor: color.brand.pink,
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing(3),
  },
  toastText: { color: color.text.primary, fontSize: typography.size.sm },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: color.border.default,
    backgroundColor: "rgba(14,10,18,0.98)",
    paddingBottom: spacing(5),
  },
  tabBar: {
    position: "absolute",
    top: 0,
    width: 28,
    height: 2,
    borderRadius: 2,
    backgroundColor: "transparent",
  },
  tabBarOn: {
    backgroundColor: color.brand.pink,
    shadowColor: color.brand.pink,
    shadowOpacity: 1,
    shadowRadius: 8,
  },
  tab: { flex: 1, minHeight: minTapTarget + spacing(3), alignItems: "center", justifyContent: "center" },
  tabText: {
    fontFamily: fonts.body,
    color: color.text.secondary,
    fontSize: typography.size.xs,
    fontWeight: "700",
  },
  tabActive: { color: color.brand.pink },
});

/** Entry component registered with Expo (takes no props). */
export function Root() {
  return <App />;
}
