import { describe, expect, it } from "vitest";
import { catalogs, createTranslator, foldForSearch, format, formatMoney, isLocale, locales } from "./index";

describe("catalogs", () => {
  const enKeys = Object.keys(catalogs.en).sort();

  it.each(locales)("%s has exactly the English keys", (locale) => {
    expect(Object.keys(catalogs[locale]).sort()).toEqual(enKeys);
  });

  it.each(locales)("%s has no empty messages", (locale) => {
    for (const [key, value] of Object.entries(catalogs[locale])) {
      expect(value.trim(), key).not.toBe("");
    }
  });

  it.each(locales)("%s keeps the same placeholders as English", (locale) => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of enKeys) {
      const k = key as keyof typeof catalogs.en;
      expect(placeholders(catalogs[locale][k]), key).toEqual(placeholders(catalogs.en[k]));
    }
  });
});

describe("translator", () => {
  it("translates with params", () => {
    expect(createTranslator("en")("nav.cartWithCount", { count: 3 })).toBe("Cart, 3 items");
    expect(createTranslator("es")("nav.cartWithCount", { count: 3 })).toBe("Carrito, 3 artículos");
  });

  it("leaves unknown placeholders visible", () => {
    expect(format("Hi {name} {other}", { name: "A" })).toBe("Hi A {other}");
  });

  it("validates locales", () => {
    expect(isLocale("es")).toBe(true);
    expect(isLocale("fr")).toBe(false);
  });
});

describe("formatMoney", () => {
  it("formats minor units", () => {
    expect(formatMoney(4599, "USD", "en")).toBe("$45.99");
  });
  it("rejects non-integer amounts", () => {
    expect(() => formatMoney(45.5, "USD", "en")).toThrow();
  });
});

describe("foldForSearch", () => {
  it("matches without accents or case", () => {
    expect(foldForSearch("Sparkling Rosé")).toContain("rose");
    expect(foldForSearch("Reserve Tequila AÑEJO")).toContain("anejo");
  });
});
