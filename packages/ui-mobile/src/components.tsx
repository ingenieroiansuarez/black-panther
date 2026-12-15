import { useEffect, useRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Modal as RNModal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { theme, useReducedMotion } from "./theme";

const { color, radius, spacing, typography, minTapTarget, fonts } = theme;

/* ---------- Button ---------- */

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "destructive";

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  accessibilityLabel?: string;
  testID?: string;
}

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled,
  loading,
  loadingLabel,
  accessibilityLabel,
  testID,
}: ButtonProps) {
  const inactive = disabled || loading;
  const fg =
    variant === "primary" || variant === "destructive"
      ? color.text.onBrand
      : variant === "tertiary"
        ? color.brand.pink
        : color.text.primary;
  return (
    <Pressable
      testID={testID}
      onPress={inactive ? undefined : onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={loading && loadingLabel ? loadingLabel : (accessibilityLabel ?? label)}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      aria-busy={!!loading}
      style={({ pressed }) => [
        styles.btn,
        styles[`btn_${variant}`],
        inactive && styles.btnDisabled,
        pressed && !inactive && styles.btnPressed,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : null}
      <Text style={[styles.btnText, { color: fg }]}>{loading && loadingLabel ? loadingLabel : label}</Text>
    </Pressable>
  );
}

/* ---------- TextField ---------- */

export interface TextFieldProps extends Omit<TextInputProps, "style"> {
  label: string;
  hint?: string;
  error?: string;
}

export function TextField({ label, hint, error, ...rest }: TextFieldProps) {
  const description = [hint, error].filter(Boolean).join(". ");
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...rest}
        accessibilityLabel={label}
        accessibilityHint={description || undefined}
        aria-invalid={error ? true : undefined}
        placeholderTextColor={color.text.secondary}
        style={[styles.input, error ? { borderColor: color.status.danger } : null]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? (
        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/* ---------- StatusBadge ---------- */

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger" | "brand";
const toneColor: Record<StatusTone, string> = {
  neutral: color.text.secondary,
  info: color.status.info,
  success: color.status.success,
  warning: color.status.warning,
  danger: color.status.danger,
  brand: color.brand.gold,
};
const toneGlyph: Record<StatusTone, string> = {
  neutral: "•",
  info: "i",
  success: "✓",
  warning: "!",
  danger: "×",
  brand: "★",
};

export function StatusBadge({ tone = "neutral", label }: { tone?: StatusTone; label: string }) {
  const c = toneColor[tone];
  return (
    <View style={[styles.badge, { borderColor: c }]} accessible accessibilityLabel={label}>
      <Text style={[styles.badgeText, { color: c }]} importantForAccessibility="no">
        {toneGlyph[tone]} {label}
      </Text>
    </View>
  );
}

/* ---------- ProductCard ---------- */

export interface ProductCardProps {
  title: string;
  providerLabel: string;
  priceLabel: string;
  kindLabel: string;
  actionLabel: string;
  actionAccessibilityLabel?: string;
  onAction: () => void;
  unavailable?: boolean;
  unavailableLabel?: string;
  testID?: string;
}

export function ProductCard(props: ProductCardProps) {
  return (
    <View style={styles.card} testID={props.testID}>
      <View style={styles.media}>
        <StatusBadge tone="brand" label={props.kindLabel} />
      </View>
      <View style={styles.cardBody}>
        <Text style={styles.title} accessibilityRole="header">
          {props.title}
        </Text>
        <Text style={styles.secondary}>{props.providerLabel}</Text>
        <View style={styles.row}>
          <Text style={styles.price}>{props.priceLabel}</Text>
          {props.unavailable && props.unavailableLabel ? (
            <StatusBadge tone="warning" label={props.unavailableLabel} />
          ) : (
            <Button
              label={props.actionLabel}
              accessibilityLabel={props.actionAccessibilityLabel}
              onPress={props.onAction}
            />
          )}
        </View>
      </View>
    </View>
  );
}

/* ---------- CartLine ---------- */

export interface CartLineProps {
  title: string;
  providerLabel: string;
  quantity: number;
  totalLabel: string;
  labels: { increase: string; decrease: string; remove: string; quantity: string };
  onQuantityChange: (next: number) => void;
  onRemove: () => void;
  minQuantity?: number;
  maxQuantity?: number;
}

export function CartLine({
  title,
  providerLabel,
  quantity,
  totalLabel,
  labels,
  onQuantityChange,
  onRemove,
  minQuantity = 1,
  maxQuantity = 99,
}: CartLineProps) {
  return (
    <View style={styles.cartLine}>
      <View style={{ flex: 1 }}>
        <Text style={styles.titleSm}>{title}</Text>
        <Text style={styles.secondary}>{providerLabel}</Text>
      </View>
      <View style={styles.row} accessibilityLabel={labels.quantity}>
        <Button
          variant="secondary"
          label="−"
          accessibilityLabel={labels.decrease}
          disabled={quantity <= minQuantity}
          onPress={() => onQuantityChange(quantity - 1)}
        />
        <Text style={styles.qty} accessibilityLiveRegion="polite">
          {quantity}
        </Text>
        <Button
          variant="secondary"
          label="+"
          accessibilityLabel={labels.increase}
          disabled={quantity >= maxQuantity}
          onPress={() => onQuantityChange(quantity + 1)}
        />
      </View>
      <Text style={styles.price}>{totalLabel}</Text>
      <Button variant="tertiary" label="×" accessibilityLabel={labels.remove} onPress={onRemove} />
    </View>
  );
}

/* ---------- AIProposalCard ---------- */

export interface AIProposalCardProps {
  title: string;
  summary: string;
  items: Array<{ id: string; label: string; detail?: string }>;
  assumptionsTitle: string;
  assumptions: string[];
  disclaimer: string;
  approveLabel: string;
  rejectLabel: string;
  approvedMessage: string;
  rejectedMessage: string;
  state: "pending" | "approved" | "rejected";
  onApprove: () => void;
  onReject: () => void;
}

export function AIProposalCard(p: AIProposalCardProps) {
  return (
    <View style={[styles.card, styles.proposal]} accessibilityLabel={p.title}>
      <Text style={styles.title} accessibilityRole="header">
        {p.title}
      </Text>
      <Text style={styles.body}>{p.summary}</Text>
      {p.items.map((i) => (
        <Text key={i.id} style={styles.body}>
          • {i.label}
          {i.detail ? ` · ${i.detail}` : ""}
        </Text>
      ))}
      {p.assumptions.length ? <Text style={styles.overline}>{p.assumptionsTitle}</Text> : null}
      {p.assumptions.map((a) => (
        <Text key={a} style={styles.secondary}>
          • {a}
        </Text>
      ))}
      <Text style={styles.secondary}>{p.disclaimer}</Text>
      <View accessibilityLiveRegion="polite">
        {p.state === "approved" ? <StatusBadge tone="success" label={p.approvedMessage} /> : null}
        {p.state === "rejected" ? <StatusBadge tone="neutral" label={p.rejectedMessage} /> : null}
      </View>
      {p.state === "pending" ? (
        <View style={styles.row}>
          <Button label={p.approveLabel} onPress={p.onApprove} />
          <Button variant="secondary" label={p.rejectLabel} onPress={p.onReject} />
        </View>
      ) : null}
    </View>
  );
}

/* ---------- Modal ---------- */

export interface ModalProps {
  visible: boolean;
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ visible, title, closeLabel, onClose, children }: ModalProps) {
  const reduced = useReducedMotion();
  return (
    <RNModal visible={visible} transparent animationType={reduced ? "none" : "fade"} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} accessibilityViewIsModal aria-modal accessibilityLabel={title}>
          <View style={styles.row}>
            <Text style={[styles.title, { flex: 1 }]} accessibilityRole="header">
              {title}
            </Text>
            <Button variant="secondary" label="×" accessibilityLabel={closeLabel} onPress={onClose} />
          </View>
          {children}
        </View>
      </View>
    </RNModal>
  );
}

/* ---------- LoadingSkeleton ---------- */

export function LoadingSkeleton({ label, lines = 3 }: { label: string; lines?: number }) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: false }),
        Animated.timing(opacity, { toValue: 0.6, duration: 700, useNativeDriver: false }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, opacity]);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
    >
      {Array.from({ length: lines }, (_, i) => (
        <Animated.View key={i} style={[styles.skeletonLine, { width: `${100 - i * 15}%`, opacity }]} />
      ))}
    </View>
  );
}

/* ---------- EmptyState ---------- */

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {body ? <Text style={[styles.secondary, { textAlign: "center" }]}>{body}</Text> : null}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: minTapTarget,
    minWidth: minTapTarget,
    paddingHorizontal: spacing(4),
    borderRadius: radius.pill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing(2),
    borderWidth: 1,
    borderColor: "transparent",
  },
  btn_primary: {
    backgroundColor: color.brand.pink,
    shadowColor: color.brand.pink,
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  btn_secondary: { backgroundColor: "transparent", borderColor: color.border.default },
  btn_tertiary: { backgroundColor: "transparent" },
  btn_destructive: { backgroundColor: color.status.danger },
  btnDisabled: { opacity: 0.55 },
  btnPressed: { opacity: 0.85 },
  btnText: { fontFamily: fonts.body, fontWeight: "800", fontSize: typography.size.md },
  field: { gap: spacing(1.5) },
  fieldLabel: { fontFamily: fonts.body, color: color.text.primary, fontWeight: "600" },
  input: {
    minHeight: minTapTarget,
    borderWidth: 1,
    borderColor: color.border.default,
    borderRadius: radius.md,
    backgroundColor: color.bg.surface,
    color: color.text.primary,
    fontFamily: fonts.body,
    paddingHorizontal: spacing(4),
  },
  hint: { color: color.text.secondary, fontSize: typography.size.sm },
  error: { color: color.status.danger, fontSize: typography.size.sm },
  badge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 2,
    alignSelf: "flex-start",
    backgroundColor: color.bg.surface,
  },
  badgeText: { fontWeight: "600", fontSize: typography.size.sm },
  card: {
    backgroundColor: color.bg.surface,
    borderColor: color.border.default,
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.6,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
  },
  media: { height: 120, backgroundColor: "#2A0F20", padding: spacing(3) },
  cardBody: { padding: spacing(4), gap: spacing(2) },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing(2) },
  title: {
    fontFamily: fonts.body,
    color: color.text.primary,
    fontSize: typography.size.md,
    fontWeight: "800",
  },
  titleSm: { color: color.text.primary, fontWeight: "600" },
  body: { color: color.text.primary },
  secondary: { color: color.text.secondary, fontSize: typography.size.sm },
  overline: { color: color.text.accent, fontSize: typography.size.sm, textTransform: "uppercase" },
  price: {
    fontFamily: fonts.display,
    color: color.brand.gold,
    fontWeight: "900",
    fontSize: typography.size.lg + 2,
  },
  qty: { color: color.text.primary, minWidth: 24, textAlign: "center", fontWeight: "700" },
  cartLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing(3),
    paddingVertical: spacing(3),
    borderBottomWidth: 1,
    borderBottomColor: color.border.default,
  },
  proposal: { padding: spacing(5), gap: spacing(3), borderColor: color.brand.pink },
  backdrop: { flex: 1, backgroundColor: "rgba(7,5,10,0.8)", justifyContent: "center", padding: spacing(4) },
  sheet: { backgroundColor: color.bg.surface, borderRadius: radius.xl, padding: spacing(6), gap: spacing(4) },
  skeletonLine: { height: 14, borderRadius: radius.sm, backgroundColor: color.bg.raised, marginBottom: 10 },
  empty: { alignItems: "center", gap: spacing(3), padding: spacing(8) },
});
