import { PROVIDERS, stepOtherActors, type MockApi } from "@bp/api-client";
import type { Delivery, DeliveryState } from "@bp/contracts";
import { ROLE_ACTIONS } from "@bp/domain";
import type { MessageKey } from "@bp/i18n";
import {
  Button,
  EmptyState,
  LoadingSkeleton,
  StatusBadge,
  TextField,
  fonts,
  theme,
  useWebFonts,
  type StatusTone,
} from "@bp/ui-mobile";
import { StatusBar } from "expo-status-bar";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { DriverSignIn } from "./sign-in";
import { DriverProvider, useCommand, useDriver, useDriverQuery, type Tab } from "./state";

const { color, spacing, typography, radius, minTapTarget } = theme;

const ACTIVE: readonly DeliveryState[] = [
  "ASSIGNED",
  "AT_PICKUP",
  "PICKED_UP",
  "IN_TRANSIT",
  "AT_DROPOFF",
  "DELIVERY_FAILED",
  "RETURNING",
];
const FINISHED: readonly DeliveryState[] = ["DELIVERED", "RETURNED"];
const shortId = (id: string) => `#${id.slice(-6).toUpperCase()}`;
const providerName = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? id;
const tone = (s: DeliveryState): StatusTone =>
  s === "DELIVERED"
    ? "success"
    : s === "DELIVERY_FAILED" || s === "RETURNING" || s === "RETURNED"
      ? "danger"
      : "info";

function Card({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={st.card} testID={testID}>
      {children}
    </View>
  );
}
const H2 = ({ children }: { children: ReactNode }) => (
  <Text style={st.h2} accessibilityRole="header">
    {children}
  </Text>
);
const P = ({ children, testID, muted }: { children: ReactNode; testID?: string; muted?: boolean }) => (
  <Text style={muted ? st.muted : st.p} testID={testID}>
    {children}
  </Text>
);

function ErrorState({ error }: { error: unknown }) {
  const { t, errorText, refresh } = useDriver();
  return (
    <View accessibilityRole="alert" testID="error-state">
      <EmptyState
        title={t("common.error.title")}
        body={errorText(error)}
        action={<Button variant="secondary" label={t("common.retry")} onPress={refresh} testID="retry" />}
      />
    </View>
  );
}

function JobSummary({ d }: { d: Delivery }) {
  const { t } = useDriver();
  return (
    <>
      <View style={st.row}>
        <Text style={st.cardTitle}>{t("driver.offerFor", { order: shortId(d.orderId) })}</Text>
        <StatusBadge tone={tone(d.state)} label={t(`delivery.${d.state}`)} />
      </View>
      <P>{t("driver.pickupAt", { provider: providerName(d.providerId) })}</P>
      <P>
        {t("driver.dropoffAt", { address: `${d.dropoff.line1}, ${d.dropoff.city} ${d.dropoff.postalCode}` })}
      </P>
      <P muted>{t("driver.items", { count: d.itemCount })}</P>
    </>
  );
}

function WorkScreen() {
  const { t, ops, driver } = useDriver();
  const { run, busy } = useCommand();
  const q = useDriverQuery(async (o) => {
    const [status, deliveries] = await Promise.all([o.myStatus(), o.listDeliveries()]);
    return { status, deliveries };
  });
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  const { status, deliveries } = q.data;
  const active = deliveries.find((d) => d.driverId === driver.id && ACTIVE.includes(d.state));
  const offers = deliveries.filter(
    (d) =>
      d.state === "UNASSIGNED" &&
      d.assignments.at(-1)?.status === "OFFERED" &&
      d.assignments.at(-1)?.driverId === driver.id
  );

  return (
    <>
      <View style={[st.row, st.availability]}>
        <Text style={st.p} nativeID="availability-label">
          {t("driver.availability")}
        </Text>
        <Switch
          value={status.online}
          disabled={busy === "online" || !!active}
          onValueChange={(v) => void run("online", () => ops.setAvailability(v))}
          accessibilityLabel={t("driver.availability")}
          accessibilityState={{ checked: status.online }}
          trackColor={{ true: color.brand.pink, false: color.border.default }}
          thumbColor={status.online ? color.text.primary : color.text.muted}
          // react-native-web reads activeThumbColor for the on state; native ignores it.
          {...({ activeThumbColor: color.text.primary } as object)}
          testID="availability"
        />
      </View>
      {active ? (
        <ActiveJob key={`${active.id}:${active.version}`} d={active} />
      ) : (
        <>
          <H2>{t("driver.offers")}</H2>
          {!status.online ? (
            <P muted testID="go-online">
              {t("driver.goOnline")}
            </P>
          ) : null}
          {offers.length === 0 ? (
            <EmptyState title={t("driver.noOffers")} />
          ) : (
            offers.map((d) => (
              <Card key={d.id} testID="offer">
                <JobSummary d={d} />
                <View style={st.row}>
                  <Button
                    label={t("driver.accept")}
                    loading={busy === `${d.id}:a`}
                    onPress={() => void run(`${d.id}:a`, () => ops.acceptOffer(d.id, d.version))}
                    testID="offer-accept"
                  />
                  <Button
                    variant="secondary"
                    label={t("driver.decline")}
                    loading={busy === `${d.id}:d`}
                    onPress={() => void run(`${d.id}:d`, () => ops.declineOffer(d.id, d.version))}
                    testID="offer-decline"
                  />
                </View>
              </Card>
            ))
          )}
        </>
      )}
    </>
  );
}

/** One screen per delivery state, each offering only the next valid action (docs/05 transitions). */
function ActiveJob({ d }: { d: Delivery }) {
  const { t, ops } = useDriver();
  const { run, busy } = useCommand();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const go = (
    k: string,
    label: string,
    fn: () => Promise<unknown>,
    variant: "primary" | "secondary" | "destructive" = "primary",
    success?: string
  ) => (
    <Button
      key={k}
      variant={variant}
      label={label}
      loading={busy === k}
      onPress={() => void run(k, fn, success)}
      testID={`job-${k}`}
    />
  );
  const canReport = d.state === "IN_TRANSIT" || d.state === "AT_DROPOFF";

  return (
    <>
      <H2>{t("driver.active")}</H2>
      <Card testID="active-job">
        <JobSummary d={d} />
        {d.state === "ASSIGNED"
          ? go("arrive-pickup", t("driver.arrivePickup"), () => ops.arriveAtPickup(d.id, d.version))
          : null}
        {d.state === "AT_PICKUP" ? (
          <>
            <TextField
              label={t("driver.pickupNote")}
              value={note}
              maxLength={280}
              error={noteError}
              onChangeText={(v) => {
                setNote(v);
                setNoteError(undefined);
              }}
              testID="pickup-note"
            />
            <Button
              label={t("driver.confirmPickup")}
              loading={busy === "pickup"}
              onPress={() => {
                if (!note.trim()) return setNoteError(t("driver.noteRequired"));
                void run("pickup", () => ops.confirmPickup(d.id, note, d.version));
              }}
              testID="job-pickup"
            />
          </>
        ) : null}
        {d.state === "PICKED_UP"
          ? go("depart", t("driver.depart"), () => ops.departPickup(d.id, d.version))
          : null}
        {d.state === "IN_TRANSIT"
          ? go("arrive-dropoff", t("driver.arriveDropoff"), () => ops.arriveAtDropoff(d.id, d.version))
          : null}
        {d.state === "AT_DROPOFF" ? (
          <View style={st.verify} testID="verify">
            <Text style={st.cardTitle}>{t("driver.verifyTitle")}</Text>
            <P muted>{t("driver.verifyNotice")}</P>
            <TextField
              label={t("driver.dropoffNote")}
              value={note}
              maxLength={280}
              onChangeText={setNote}
              testID="dropoff-note"
            />
            {go(
              "pass",
              t("driver.verifyPass"),
              () => ops.completeDelivery(d.id, "SIM_PASSED", note, d.version),
              "primary",
              t("driver.done")
            )}
            {go(
              "fail",
              t("driver.verifyFail"),
              () => ops.completeDelivery(d.id, "SIM_FAILED", note, d.version),
              "secondary"
            )}
          </View>
        ) : null}
        {d.state === "DELIVERY_FAILED" ? (
          <>
            <P testID="failed-reason">{t("driver.failed", { reason: d.failureReason ?? "" })}</P>
            {go("return", t("driver.startReturn"), () => ops.startReturn(d.id, d.version))}
          </>
        ) : null}
        {d.state === "RETURNING"
          ? go("returned", t("driver.confirmReturned"), () => ops.confirmReturned(d.id, d.version))
          : null}

        {canReport && !reporting ? (
          <Button
            variant="tertiary"
            label={t("driver.exception")}
            onPress={() => setReporting(true)}
            testID="job-report"
          />
        ) : null}
        {canReport && reporting ? (
          <>
            <TextField
              label={t("driver.exceptionReason")}
              value={reason}
              maxLength={280}
              error={reasonError}
              onChangeText={(v) => {
                setReason(v);
                setReasonError(undefined);
              }}
              testID="exception-reason"
            />
            <View style={st.row}>
              <Button
                variant="destructive"
                label={t("driver.sendException")}
                loading={busy === "report"}
                onPress={() => {
                  if (!reason.trim()) return setReasonError(t("ops.reason.required"));
                  void run("report", () => ops.reportException(d.id, reason, d.version));
                }}
                testID="job-report-send"
              />
              <Button variant="tertiary" label={t("ops.cancel")} onPress={() => setReporting(false)} />
            </View>
          </>
        ) : null}
      </Card>
    </>
  );
}

function HistoryScreen() {
  const { t, driver, dateTime } = useDriver();
  const q = useDriverQuery((o) => o.listDeliveries());
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingSkeleton label={t("common.loading")} lines={3} />;
  const done = q.data.filter((d) => d.driverId === driver.id && FINISHED.includes(d.state));
  const delivered = done.filter((d) => d.state === "DELIVERED").length;
  // SCR-DR-017: counts only. Pay rates are a business decision outside the prototype.
  const summary = (
    <Card testID="earnings">
      <Text style={st.cardTitle}>{t("driver.summary")}</Text>
      <P testID="summary-delivered">{t("driver.summaryDelivered", { count: delivered })}</P>
      <P testID="summary-returned">{t("driver.summaryReturned", { count: done.length - delivered })}</P>
      <P muted>{t("driver.earningsNote")}</P>
    </Card>
  );
  if (done.length === 0)
    return (
      <>
        {summary}
        <EmptyState title={t("driver.noHistory")} />
      </>
    );
  return (
    <>
      {summary}
      <H2>{t("driver.history")}</H2>
      {done.map((d) => (
        <Card key={d.id} testID="history-item">
          <JobSummary d={d} />
          <P muted>{dateTime(d.updatedAt)}</P>
          {d.failureReason ? <P muted>{d.failureReason}</P> : null}
        </Card>
      ))}
    </>
  );
}

/** SCR-DR-020 profile and settings, SCR-DR-019 help. */
function ProfileScreen() {
  const { t, driver, locale, setLocale, account, signOut } = useDriver();
  const [leaving, setLeaving] = useState(false);
  const q = useDriverQuery((o) => o.myStatus());
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingSkeleton label={t("common.loading")} lines={3} />;
  return (
    <>
      <H2>{t("driver.profile")}</H2>
      <Card testID="profile">
        <Text style={st.cardTitle}>{driver.name}</Text>
        <P>{t(`role.${driver.role}`)}</P>
        <P testID="profile-status">{t(q.data.online ? "driver.statusOnline" : "driver.statusOffline")}</P>
        <Button
          variant="secondary"
          label={t("driver.languageSwitch", { language: locale === "en" ? "Español" : "English" })}
          onPress={() => setLocale(locale === "en" ? "es" : "en")}
          testID="profile-language"
        />
        {account ? (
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
        ) : null}
      </Card>
      <Card testID="profile-permissions">
        <Text style={st.cardTitle}>{t("driver.permissions")}</Text>
        {ROLE_ACTIONS[driver.role].map((a) => (
          <P key={a}>{t(`ops.action.${a.replace(".", "_")}` as MessageKey)}</P>
        ))}
      </Card>
      <Card testID="profile-help">
        <Text style={st.cardTitle}>{t("driver.help")}</Text>
        <P>{t("driver.helpJob")}</P>
        <P muted>{t("driver.helpAccount")}</P>
      </Card>
    </>
  );
}

/** Simulation tools: other actors play their part so a driver can see the whole storyboard. */
function SimTools() {
  const { t, simWorld, sim, showToast, refresh, errorText } = useDriver();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<string | void>, refreshAfter = true) => {
    setBusy(true);
    try {
      showToast((await fn()) ?? t("ops.sim.done"));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
      if (refreshAfter) refresh();
    }
  };
  return (
    <View style={st.sim} testID="sim-tools">
      <Text style={st.cardTitle} accessibilityRole="header">
        {t("ops.sim.title")}
      </Text>
      <P muted>{t("driver.simHint")}</P>
      <Button
        variant="secondary"
        disabled={busy}
        label={t("ops.sim.demoDelivery")}
        onPress={() => void run(() => sim.sim.placeDemoOrder("DELIVERY").then(() => undefined))}
        testID="sim-demo-delivery"
      />
      <Button
        variant="secondary"
        disabled={busy}
        label={t("ops.sim.step")}
        onPress={() =>
          void run(async () => {
            const s = await stepOtherActors(simWorld, ["DRIVER"]);
            return s ? t("ops.sim.stepDone", { actor: s.actorName, action: s.action }) : t("ops.sim.nothing");
          })
        }
        testID="sim-step"
      />
      <Button
        variant="secondary"
        disabled={busy}
        label={t("ops.sim.fault")}
        onPress={() => void run(() => sim.sim.injectFault("NEXT_REQUEST_TIMEOUT"), false)}
        testID="sim-fault"
      />
      <Button
        variant="secondary"
        disabled={busy}
        label={t("ops.sim.reset")}
        onPress={() => void run(() => sim.sim.reset())}
        testID="sim-reset"
      />
    </View>
  );
}

function Shell() {
  const { t, tab, setTab, toast, locale, setLocale, driver, switchDriver, account, simAvailable } =
    useDriver();
  useWebFonts();
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "work", label: t("driver.tab.work") },
    { id: "history", label: t("driver.tab.history") },
    { id: "profile", label: t("driver.tab.profile") },
  ];
  return (
    <View style={st.root}>
      <StatusBar style="light" />
      <Text style={st.banner}>{t("app.simulationBanner")}</Text>
      <View style={st.header}>
        <Text style={st.brand} accessibilityRole="header">
          {t("ops.app.driver")}
        </Text>
        <View style={st.row}>
          {account ? (
            <Text style={st.headerText} testID="driver-name">
              {driver.name}
            </Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("driver.switchActor")}
              accessibilityHint={driver.name}
              onPress={switchDriver}
              style={st.headerBtn}
              testID="switch-driver"
            >
              <Text style={st.headerText} testID="driver-name">
                {driver.name}
              </Text>
            </Pressable>
          )}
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
      <ScrollView style={st.body} contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {tab === "work" ? <WorkScreen /> : tab === "history" ? <HistoryScreen /> : <ProfileScreen />}
        {simAvailable ? <SimTools /> : null}
      </ScrollView>
      {toast ? (
        <View style={st.toast} accessibilityLiveRegion="polite" accessibilityRole="alert" testID="toast">
          <Text style={st.p}>{toast}</Text>
        </View>
      ) : null}
      <View style={st.tabs} accessibilityRole="tablist">
        {tabs.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="tab"
            accessibilityLabel={x.label}
            accessibilityState={{ selected: tab === x.id }}
            onPress={() => setTab(x.id)}
            style={st.tab}
            testID={`tab-${x.id}`}
          >
            <View style={[st.tabBar, tab === x.id && st.tabBarOn]} />
            <Text style={[st.tabText, tab === x.id && st.tabActive]}>{x.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function App({ api }: { api?: MockApi } = {}) {
  return (
    <DriverProvider api={api} signIn={(p) => <DriverSignIn {...p} />}>
      <Shell />
    </DriverProvider>
  );
}

/** Entry component registered with Expo (takes no props). */
export function Root() {
  return <App />;
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg.canvas, paddingTop: spacing(10) },
  banner: {
    color: color.brand.gold,
    backgroundColor: color.bg.raised,
    fontFamily: fonts.body,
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
    color: color.text.primary,
    fontFamily: fonts.display,
    fontSize: typography.size.xl,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  headerBtn: {
    minHeight: minTapTarget,
    minWidth: minTapTarget,
    justifyContent: "center",
    paddingHorizontal: spacing(1),
  },
  headerText: {
    color: color.text.primary,
    fontFamily: fonts.body,
    fontSize: typography.size.sm,
    fontWeight: "700",
  },
  body: { flex: 1 },
  content: { padding: spacing(4), paddingBottom: spacing(10), gap: spacing(3) },
  h2: {
    color: color.text.primary,
    fontFamily: fonts.display,
    fontSize: typography.size.xl,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.3,
    marginTop: spacing(2),
  },
  p: {
    color: color.text.primary,
    fontFamily: fonts.body,
    fontSize: typography.size.md,
    lineHeight: typography.size.md * 1.5,
    flexShrink: 1,
  },
  muted: {
    color: color.text.secondary,
    fontFamily: fonts.body,
    fontSize: typography.size.sm,
    lineHeight: typography.size.sm * 1.5,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing(2),
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  availability: {
    minHeight: minTapTarget,
    paddingVertical: spacing(2),
    borderBottomWidth: 1,
    borderBottomColor: color.border.default,
  },
  card: {
    backgroundColor: color.bg.surface,
    borderRadius: radius.lg,
    padding: spacing(4),
    gap: spacing(2),
    borderWidth: 1,
    borderColor: color.border.default,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  cardTitle: {
    color: color.text.primary,
    fontFamily: fonts.display,
    fontSize: typography.size.lg,
    fontWeight: "900",
    textTransform: "uppercase",
    letterSpacing: 0.3,
    flexShrink: 1,
  },
  verify: {
    gap: spacing(2),
    padding: spacing(3),
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.brand.gold,
  },
  sim: {
    marginTop: spacing(6),
    gap: spacing(2),
    padding: spacing(4),
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: color.brand.gold,
  },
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
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: color.border.default,
    backgroundColor: color.bg.surface,
    paddingBottom: spacing(5),
  },
  tab: { flex: 1, minHeight: minTapTarget + spacing(3), alignItems: "center", justifyContent: "center" },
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
  tabText: {
    color: color.text.secondary,
    fontFamily: fonts.body,
    fontSize: typography.size.sm,
    fontWeight: "700",
  },
  tabActive: { color: color.brand.pink },
});
