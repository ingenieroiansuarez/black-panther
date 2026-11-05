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
