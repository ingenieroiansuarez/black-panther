import type { BookingState, CatalogItem, OrderState } from "@bp/contracts";
import { Button, EmptyState, theme, type StatusTone } from "@bp/ui-mobile";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useApp, useAsync } from "./state";

const { color, spacing, typography, radius, minTapTarget, fonts } = theme;

export function Screen({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={s.screenContent}
      testID={testID}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export const H1 = ({ children }: { children: ReactNode }) => (
  <Text style={s.h1} accessibilityRole="header">
    {children}
  </Text>
);
export const H2 = ({ children }: { children: ReactNode }) => (
  <Text style={s.h2} accessibilityRole="header">
    {children}
  </Text>
);
export const P = ({ children, testID }: { children: ReactNode; testID?: string }) => (
  <Text style={s.p} testID={testID}>
    {children}
  </Text>
);
export const Notice = ({ children }: { children: ReactNode }) => <Text style={s.notice}>{children}</Text>;
export const Strong = ({ children, testID }: { children: ReactNode; testID?: string }) => (
  <Text style={s.strong} testID={testID}>
    {children}
  </Text>
);

export function Panel({
  tone,
  children,
  testID,
  alert,
}: {
  tone?: "warning" | "danger" | "success";
  children: ReactNode;
  testID?: string;
  alert?: boolean;
}) {
  const border =
    tone === "warning"
      ? color.status.warning
      : tone === "danger"
        ? color.status.danger
        : tone === "success"
          ? color.status.success
          : color.border.default;
  return (
    <View
      style={[s.panel, { borderColor: border }]}
      testID={testID}
      accessibilityRole={alert ? "alert" : undefined}
      accessibilityLiveRegion={alert ? "polite" : undefined}
    >
      {children}
    </View>
  );
}

export const Row = ({ children }: { children: ReactNode }) => <View style={s.row}>{children}</View>;

/** Single choice inside a group; RN has no native radio, so role + checked state are explicit. */
export function Radio({
  label,
  checked,
  onPress,
  testID,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={label}
      style={s.choice}
    >
      <View style={[s.radio, checked && s.radioOn]} />
      <Text style={s.p}>{label}</Text>
    </Pressable>
  );
}

export function Checkbox({
  label,
  checked,
  onPress,
  testID,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={label}
      style={s.box}
    >
      <Text style={[s.boxMark, checked && s.boxMarkOn]} importantForAccessibility="no">
        {checked ? "✓" : ""}
      </Text>
    </Pressable>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useApp();
  return (
    <View accessibilityRole="alert" testID="error-state">
      <EmptyState
        title={t("common.error.title")}
        body={message}
        action={
          onRetry ? <Button variant="secondary" label={t("common.retry")} onPress={onRetry} /> : undefined
        }
      />
    </View>
  );
}

export function usePriceLabel() {
  const { t, money } = useApp();
  return (item: Pick<CatalogItem, "price" | "priceUnit">) => {
    const price = money(item.price.minorUnits);
    return item.priceUnit === "HOUR"
      ? t("catalog.perHour", { price })
      : item.priceUnit === "FROM"
        ? t("catalog.from", { price })
        : price;
  };
}

export function useProviders() {
  const { api } = useApp();
  const { data } = useAsync(() => api.listProviders(), [api]);
  return (id: string) => data?.find((p) => p.id === id)?.name ?? "";
}

export const bookingTone = (st: BookingState): StatusTone =>
  st === "COMPLETED" || st === "CONFIRMED"
    ? "success"
    : st === "DECLINED" || st === "CANCELLED" || st === "EXPIRED" || st === "DISPUTED"
      ? "danger"
      : st === "PENDING_ACCEPTANCE" || st === "REQUESTED"
        ? "warning"
        : "info";

export const orderTone = (st: OrderState): StatusTone =>
  st === "FULFILLED"
    ? "success"
    : st === "CANCELLED" || st === "REJECTED" || st === "FULFILLMENT_FAILED"
      ? "danger"
      : st === "CANCEL_REQUESTED" || st === "CANCEL_DENIED"
        ? "warning"
        : "info";

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.bg.canvas },
  screenContent: { padding: spacing(4), paddingBottom: spacing(10), gap: spacing(3) },
  h1: {
    fontFamily: fonts.display,
    color: color.text.primary,
    fontSize: typography.size.xxl - 4,
    lineHeight: typography.size.xxl - 2,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  h2: {
    fontFamily: fonts.display,
    color: color.text.primary,
    fontSize: typography.size.xl - 2,
    fontWeight: "900",
    marginTop: spacing(2),
  },
  p: {
    fontFamily: fonts.body,
    color: color.text.secondary,
    fontSize: typography.size.md,
    lineHeight: typography.size.md * 1.5,
    flexShrink: 1,
  },
  notice: {
    fontFamily: fonts.body,
    color: color.text.secondary,
    fontSize: typography.size.sm,
    lineHeight: typography.size.sm * 1.5,
  },
  strong: { color: color.text.accent, fontSize: typography.size.lg, fontWeight: "700" },
  panel: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing(4),
    gap: spacing(2),
    backgroundColor: color.bg.surface,
  },
  row: { flexDirection: "row", alignItems: "center", gap: spacing(2), flexWrap: "wrap" },
  choice: { flexDirection: "row", alignItems: "center", gap: spacing(3), minHeight: minTapTarget },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: color.text.secondary },
  radioOn: { borderColor: color.brand.pink, backgroundColor: color.brand.pink },
  box: { width: minTapTarget, height: minTapTarget, alignItems: "center", justifyContent: "center" },
  boxMark: {
    width: 26,
    height: 26,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: color.text.secondary,
    color: color.text.onBrand,
    textAlign: "center",
    fontWeight: "700",
  },
  boxMarkOn: { backgroundColor: color.brand.pink, borderColor: color.brand.pink },
  card: {
    backgroundColor: color.bg.surface,
    borderRadius: radius.lg,
    overflow: "hidden",
    padding: spacing(4),
    gap: spacing(1),
    borderWidth: 1,
    borderColor: color.border.default,
  },
  cardTitle: {
    fontFamily: fonts.display,
    color: color.text.primary,
    fontSize: typography.size.xl - 4,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  bubble: {
    borderWidth: 1,
    borderColor: color.border.default,
    borderRadius: radius.md,
    padding: spacing(3),
    gap: spacing(1),
    marginRight: spacing(8),
    backgroundColor: color.bg.raised,
  },
  bubbleMine: { marginRight: 0, marginLeft: spacing(8), borderColor: color.brand.pink },
  bubbleMeta: { color: color.text.secondary, fontSize: typography.size.xs },
  link: {
    color: color.brand.pink,
    fontSize: typography.size.md,
    fontWeight: "700",
    minHeight: minTapTarget,
    textAlignVertical: "center",
    paddingVertical: spacing(3),
  },
});

/** A tappable card that opens another screen. */
export function CardLink({
  onPress,
  children,
  testID,
  label,
}: {
  onPress: () => void;
  children: ReactNode;
  testID?: string;
  label?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={s.card}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}

/** One message in a conversation; own messages sit on the right. */
export function Bubble({
  mine,
  meta,
  children,
  testID,
}: {
  mine: boolean;
  meta: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={[s.bubble, mine ? s.bubbleMine : null]} testID={testID}>
      <Text style={s.bubbleMeta}>{meta}</Text>
      <Text style={s.p}>{children}</Text>
    </View>
  );
}
