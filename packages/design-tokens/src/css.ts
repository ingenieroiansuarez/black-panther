import { color, motion, radius, shadow, spacingBase, typography } from "./tokens";

function flatten(prefix: string, obj: Record<string, unknown>, out: Record<string, string>): void {
  for (const [k, v] of Object.entries(obj)) {
    const key = `${prefix}-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    if (v && typeof v === "object") flatten(key, v as Record<string, unknown>, out);
    else out[key] = typeof v === "number" ? `${v}px` : String(v);
  }
}

/** Map of CSS custom property name -> value, e.g. `--bp-color-bg-canvas`. */
export function cssVariables(): Record<string, string> {
  const out: Record<string, string> = {};
  flatten("--bp-color", color, out);
  flatten("--bp-radius", radius, out);
  flatten("--bp-font-size", typography.size, out);
  out["--bp-font-display"] = typography.fontFamily.display;
  out["--bp-font-body"] = typography.fontFamily.body;
  out["--bp-space"] = `${spacingBase}px`;
  for (const [k, v] of Object.entries(motion.duration)) out[`--bp-duration-${k}`] = `${v}ms`;
  for (const [k, v] of Object.entries(motion.easing)) out[`--bp-easing-${k}`] = v;
  flatten("--bp-shadow", shadow, out);
  out["--bp-line-height-display"] = String(typography.lineHeight.display);
  out["--bp-letter-spacing-display"] = typography.letterSpacing.display;
  return out;
}

/** A `:root { ... }` stylesheet with every token, plus a reduced-motion override. */
export function cssVariablesStylesheet(): string {
  const body = Object.entries(cssVariables())
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  const reduced = Object.keys(motion.duration)
    .map((k) => `    --bp-duration-${k}: 0ms;`)
    .join("\n");
  return `:root {\n${body}\n}\n@media (prefers-reduced-motion: reduce) {\n  :root {\n${reduced}\n  }\n}\n`;
}
