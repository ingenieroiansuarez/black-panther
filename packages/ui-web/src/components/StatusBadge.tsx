import { cx } from "../cx";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger" | "brand";

const glyph: Record<StatusTone, string> = {
  neutral: "•",
  info: "i",
  success: "✓",
  warning: "!",
  danger: "×",
  brand: "★",
};

export interface StatusBadgeProps {
  tone?: StatusTone;
  /** Translated status text. Color is never the only cue: text and a glyph are always shown. */
  label: string;
  className?: string;
}

export function StatusBadge({ tone = "neutral", label, className }: StatusBadgeProps) {
  return (
    <span className={cx("bp-badge", `bp-badge--${tone}`, className)}>
      <span className="bp-badge__glyph" aria-hidden="true">
        {glyph[tone]}
      </span>
      {label}
    </span>
  );
}
