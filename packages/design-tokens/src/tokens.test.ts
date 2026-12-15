import { describe, expect, it } from "vitest";
import { contrastPairs, contrastRatio, cssVariables, cssVariablesStylesheet, spacing } from "./index";

describe("contrast", () => {
  it("computes known ratios", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it.each(contrastPairs)("$name meets $min:1", ({ fg, bg, min }) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
  });

  it("rejects invalid hex", () => {
    expect(() => contrastRatio("pink", "#000000")).toThrow();
  });
});

describe("css variables", () => {
  it("exposes semantic color tokens", () => {
    const vars = cssVariables();
    expect(vars["--bp-color-bg-canvas"]).toBe("#07050A");
    expect(vars["--bp-color-brand-pink"]).toBe("#FF4FA3");
    expect(vars["--bp-color-text-on-brand"]).toBe("#07050A");
    expect(vars["--bp-radius-md"]).toBe("14px");
    expect(vars["--bp-easing-out"]).toMatch(/cubic-bezier/);
    expect(vars["--bp-shadow-glow-pink"]).toMatch(/rgba\(255,79,163/);
  });

  it("zeroes motion durations for reduced motion", () => {
    expect(cssVariablesStylesheet()).toMatch(/prefers-reduced-motion: reduce[\s\S]*--bp-duration-base: 0ms/);
  });

  it("uses a 4px spacing scale", () => {
    expect(spacing(4)).toBe(16);
  });
});
