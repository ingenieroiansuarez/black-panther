export type PantherMood = "idle" | "listening" | "thinking" | "success" | "error" | "celebration";

export interface PantherMarkProps {
  /** Translated alt text. Pass an empty string when purely decorative. */
  label: string;
  size?: number;
  mood?: PantherMood;
}

/**
 * PLACEHOLDER mascot mark — an original geometric feline head, NOT final artwork and
 * not based on any existing cartoon character. Replace via this single component once
 * the illustration is approved (ADR-007). `mood` maps to the asset slots in docs/08.
 */
export function PantherMark({ label, size = 48, mood = "idle" }: PantherMarkProps) {
  const decorative = label === "";
  return (
    <svg
      className={`bp-panther bp-panther--${mood}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      data-placeholder="true"
    >
      <path
        d="M10 6 L24 20 L40 20 L54 6 L56 34 Q56 56 32 58 Q8 56 8 34 Z"
        fill="var(--bp-color-brand-pink, #F28BBD)"
      />
      <path
        d="M14 14 L21 21 L15 26 Z M50 14 L43 21 L49 26 Z"
        fill="var(--bp-color-bg-canvas, #100C14)"
        opacity="0.35"
      />
      <path d="M19 32 Q24 27 29 32 Q24 35 19 32 Z" fill="var(--bp-color-brand-gold, #D4AF37)" />
      <path d="M35 32 Q40 27 45 32 Q40 35 35 32 Z" fill="var(--bp-color-brand-gold, #D4AF37)" />
      <circle cx="24" cy="31.5" r="1.6" fill="var(--bp-color-bg-canvas, #100C14)" />
      <circle cx="40" cy="31.5" r="1.6" fill="var(--bp-color-bg-canvas, #100C14)" />
      <path d="M29 42 L35 42 L32 46 Z" fill="var(--bp-color-bg-canvas, #100C14)" />
      <path
        d="M32 46 Q28 50 25 48 M32 46 Q36 50 39 48"
        stroke="var(--bp-color-bg-canvas, #100C14)"
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}
