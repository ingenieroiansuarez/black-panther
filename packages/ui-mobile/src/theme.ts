import { color, minTapTarget, motion, radius, spacing, typography } from "@bp/design-tokens";
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

export const theme = { color, radius, spacing, typography, motion, minTapTarget } as const;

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
