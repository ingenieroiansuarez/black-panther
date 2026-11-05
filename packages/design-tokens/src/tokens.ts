/**
 * Black Panther design tokens.
 *
 * STATUS: PROPOSED — palette and radii come from docs/08_DESIGN_SYSTEM.md and still
 * require visual approval (ADR-007). Components must consume the semantic tokens,
 * never the primitive hex values directly.
 */

export const primitives = {
  black900: "#100C14",
  black800: "#1C1521",
  black700: "#271D2D",
  plum600: "#4B3A4A",
  pink400: "#F28BBD",
  pink300: "#F7AFD2",
  gold400: "#D4AF37",
  gold300: "#E5C766",
  white50: "#FFF5FA",
  mauve200: "#CBBCC9",
  green300: "#6FD3A0",
  amber300: "#F2C14E",
  red300: "#FF8A94",
  blue300: "#8CB8FF",
} as const;

const p = primitives;

export const color = {
  bg: {
    canvas: p.black900,
    surface: p.black800,
    raised: p.black700,
  },
  brand: {
    pink: p.pink400,
    pinkHover: p.pink300,
    gold: p.gold400,
    goldHover: p.gold300,
  },
  text: {
    primary: p.white50,
    secondary: p.mauve200,
    onBrand: p.black900,
    accent: p.gold400,
  },
  border: {
    default: p.plum600,
    focus: p.gold400,
  },
  status: {
    success: p.green300,
    warning: p.amber300,
    danger: p.red300,
    info: p.blue300,
  },
} as const;

export const radius = { sm: 8, md: 12, lg: 20, xl: 28, pill: 999 } as const;

export const spacingBase = 4;
/** spacing(n) = n * 4px */
export const spacing = (n: number): number => n * spacingBase;

export const typography = {
  fontFamily: {
    display: '"Playfair Display", Georgia, "Times New Roman", serif',
    body: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  size: { xs: 12, sm: 14, md: 16, lg: 20, xl: 28, xxl: 40 },
  weight: { regular: 400, medium: 500, bold: 700 },
  lineHeight: { tight: 1.2, normal: 1.5 },
} as const;

export const motion = {
  duration: { fast: 120, base: 200, slow: 300, celebrate: 600 },
  easing: { standard: "cubic-bezier(0.2, 0, 0, 1)" },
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
  { name: "border.focus on canvas (non-text)", fg: color.border.focus, bg: color.bg.canvas, min: 3 },
];
