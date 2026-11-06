import { en, type Catalog, type MessageKey } from "./locales/en";
import { es } from "./locales/es";

export type { Catalog, MessageKey };

export const catalogs = { en, es } as const satisfies Record<string, Catalog>;
export type Locale = keyof typeof catalogs;
export const locales = Object.keys(catalogs) as Locale[];
export const defaultLocale: Locale = "en";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && value in catalogs;
}

/** Greeting for a local hour of the day (0-23). */
export function greetingKey(
  hour: number
): "home.greeting.morning" | "home.greeting.afternoon" | "home.greeting.evening" {
  if (hour >= 5 && hour < 12) return "home.greeting.morning";
  if (hour >= 12 && hour < 18) return "home.greeting.afternoon";
  return "home.greeting.evening";
}

export type Params = Record<string, string | number>;

/** Replace {name} placeholders. Unknown placeholders are left visible so gaps are noticed. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );
}

export type Translate = (key: MessageKey, params?: Params) => string;

export function createTranslator(locale: Locale): Translate {
  const catalog: Catalog = catalogs[locale];
  return (key, params) => format(catalog[key] ?? en[key] ?? key, params);
}

/** Format integer minor units (ISO 4217) for display. Money is never a float in the domain. */
export function formatMoney(minorUnits: number, currency: string, locale: Locale): string {
  if (!Number.isInteger(minorUnits)) throw new Error("Money must be integer minor units");
  const tag = locale === "es" ? "es-US" : "en-US";
  return new Intl.NumberFormat(tag, { style: "currency", currency }).format(minorUnits / 100);
}

/** Lower-cases and drops accents, so a search for "rose" finds "Rosé" and "anejo" finds "Añejo". */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}
