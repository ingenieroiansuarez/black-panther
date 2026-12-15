import { color, minTapTarget, motion, radius, spacing, typography } from "@bp/design-tokens";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Font families. On the web export the Google Fonts stylesheet provides them; native builds
 * have no bundled font files yet, so they fall back to the system font (undefined) instead
 * of naming a family the OS does not know.
 */
export const fonts = {
  display: Platform.OS === "web" ? typography.fontFamily.display : undefined,
  body: Platform.OS === "web" ? typography.fontFamily.body : undefined,
} as const;

export const theme = { color, radius, spacing, typography, motion, minTapTarget, fonts } as const;

/** Adds the web font stylesheet once, on the web export only. */
export function useWebFonts(): void {
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    if (document.getElementById("bp-web-fonts")) return;
    const link = document.createElement("link");
    link.id = "bp-web-fonts";
    link.rel = "stylesheet";
    link.href = typography.webFontsHref;
    document.head.appendChild(link);
  }, []);
}

/** Tracks the OS "reduce motion" setting so animations can be skipped. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((value) => active && setReduced(value))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setReduced);
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);
  return reduced;
}
