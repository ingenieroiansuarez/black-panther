/**
 * Black Panther design tokens, v2 (2026-12-15 redesign, direction A "Medianoche neón").
 *
 * Brand colors stay black, pink and gold (docs/08_DESIGN_SYSTEM.md); v2 deepens the
 * black, makes pink brighter so it reads as neon light, and adds glow, display type
 * and motion tokens. Components must consume the semantic tokens,
 * never the primitive hex values directly.
 */

export const primitives = {
  black950: "#07050A",
  black900: "#0E0A12",
  black800: "#151019",
  black700: "#1E1623",
  plum600: "#3A2C40",
  plum500: "#4E3D55",
  pink500: "#FF4FA3",
  pink400: "#FF6FB5",
  pink300: "#FFA3CF",
  gold400: "#E8C15A",
  gold300: "#F3D68A",
  white50: "#FFF3F8",
  mauve200: "#D9C8D4",
  mauve300: "#B9A8B5",
  green300: "#6FD3A0",
  amber300: "#F2C14E",
  red300: "#FF8A94",
  blue300: "#8CB8FF",
} as const;

const p = primitives;

/**
 * Direction A, "Medianoche neón" (.design/direcciones.md): deep black, pink used
 * as emitted light (glow), gold as the second accent, giant condensed display type.
 */
export const color = {
  bg: {
    canvas: p.black950,
    surface: p.black800,
    raised: p.black700,
  },
  brand: {
    pink: p.pink500,
    pinkHover: p.pink400,
    gold: p.gold400,
    goldHover: p.gold300,
  },
  text: {
    primary: p.white50,
    secondary: p.mauve200,
    muted: p.mauve300,
    onBrand: p.black950,
    accent: p.gold400,
  },
  border: {
    default: p.plum600,
    strong: p.plum500,
    focus: p.gold400,
  },
  status: {
    success: p.green300,
    warning: p.amber300,
    danger: p.red300,
    info: p.blue300,
  },
} as const;

/** Glows and shadows: pink is light, so elevation reads as emitted glow, not grey drop shadow. */
export const shadow = {
  card: "0 1px 0 rgba(255,255,255,0.04) inset, 0 24px 48px -24px rgba(0,0,0,0.9)",
  glowPink: "0 0 0 1px rgba(255,79,163,0.9), 0 10px 40px -6px rgba(255,79,163,0.65)",
  glowGold: "0 0 0 1px rgba(232,193,90,0.9), 0 10px 36px -8px rgba(232,193,90,0.5)",
  neonText: "0 0 24px rgba(255,79,163,0.55)",
} as const;

export const radius = { sm: 8, md: 14, lg: 20, xl: 28, pill: 999 } as const;

export const spacingBase = 4;
/** spacing(n) = n * 4px */
export const spacing = (n: number): number => n * spacingBase;

export const typography = {
  fontFamily: {
    display: '"Big Shoulders Display", "Arial Narrow", Impact, sans-serif',
    body: 'Manrope, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  /** Google Fonts stylesheet for the two families above (web apps load it in <head>). */
  webFontsHref:
    "https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;900&family=Manrope:wght@400;500;600;800&display=swap",
  size: { xs: 12, sm: 14, md: 16, lg: 20, xl: 28, xxl: 40, display: 64, mega: 120 },
  weight: { regular: 400, medium: 500, bold: 700, heavy: 800, black: 900 },
  lineHeight: { tight: 1.2, normal: 1.5, display: 0.88 },
  letterSpacing: { display: "-0.02em" },
} as const;

export const motion = {
  duration: { fast: 120, base: 200, slow: 320, reveal: 900, celebrate: 600 },
  easing: {
    standard: "cubic-bezier(0.2, 0, 0, 1)",
    /** Entrances: fast start, long settle. Never ease-in for something appearing. */
    out: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    /** Small overshoot for press/settle feedback. */
    spring: "cubic-bezier(0.3, 1.4, 0.5, 1)",
  },
} as const;

/** Minimum touch target in px (WCAG 2.2 / docs/08). */
export const minTapTarget = 44;

/**
 * Text/background pairs used by components. Every pair is checked against
 * WCAG AA in tests (4.5:1 normal text, 3:1 for non-text UI such as borders).
 */
export const contrastPairs: ReadonlyArray<{ name: string; fg: string; bg: string; min: number }> = [
  { name: "text.primary on canvas", fg: color.text.primary, bg: color.bg.canvas, min: 4.5 },
  { name: "text.primary on surface", fg: color.text.primary, bg: color.bg.surface, min: 4.5 },
  { name: "text.primary on raised", fg: color.text.primary, bg: color.bg.raised, min: 4.5 },
  { name: "text.secondary on canvas", fg: color.text.secondary, bg: color.bg.canvas, min: 4.5 },
  { name: "text.secondary on surface", fg: color.text.secondary, bg: color.bg.surface, min: 4.5 },
  { name: "text.secondary on raised", fg: color.text.secondary, bg: color.bg.raised, min: 4.5 },
  { name: "text.accent (gold) on canvas", fg: color.text.accent, bg: color.bg.canvas, min: 4.5 },
  { name: "text.accent (gold) on surface", fg: color.text.accent, bg: color.bg.surface, min: 4.5 },
  { name: "brand.pink on canvas", fg: color.brand.pink, bg: color.bg.canvas, min: 4.5 },
  { name: "brand.pink on surface", fg: color.brand.pink, bg: color.bg.surface, min: 4.5 },
  { name: "text.onBrand on brand.pink", fg: color.text.onBrand, bg: color.brand.pink, min: 4.5 },
  { name: "text.onBrand on brand.pinkHover", fg: color.text.onBrand, bg: color.brand.pinkHover, min: 4.5 },
  { name: "text.onBrand on brand.gold", fg: color.text.onBrand, bg: color.brand.gold, min: 4.5 },
  { name: "status.success on surface", fg: color.status.success, bg: color.bg.surface, min: 4.5 },
  { name: "status.warning on surface", fg: color.status.warning, bg: color.bg.surface, min: 4.5 },
  { name: "status.danger on surface", fg: color.status.danger, bg: color.bg.surface, min: 4.5 },
  { name: "status.info on surface", fg: color.status.info, bg: color.bg.surface, min: 4.5 },
  { name: "text.muted on canvas", fg: color.text.muted, bg: color.bg.canvas, min: 4.5 },
  { name: "text.muted on surface", fg: color.text.muted, bg: color.bg.surface, min: 4.5 },
  { name: "text.onBrand on brand.gold", fg: color.text.onBrand, bg: color.brand.goldHover, min: 4.5 },
  { name: "border.focus on canvas (non-text)", fg: color.border.focus, bg: color.bg.canvas, min: 3 },
];
