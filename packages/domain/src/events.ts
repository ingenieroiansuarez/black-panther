import type { CatalogItem, EventDraft, EventDraftItem, Money } from "@bp/contracts";
import { multiply, sum } from "./money";

type Missing = EventDraft["missingFields"][number];

/** Mandatory fields before an event can be quoted for confirmation (docs/11 EventDraft). */
export function missingFields(d: Pick<EventDraft, "title" | "dateTime" | "guestCount" | "venue">): Missing[] {
  const missing: Missing[] = [];
  if (!d.title.trim()) missing.push("title");
  if (!d.dateTime) missing.push("dateTime");
  if (!d.guestCount) missing.push("guestCount");
  if (!d.venue?.trim()) missing.push("venue");
  return missing;
}

export const isConfirmable = (d: EventDraft) => missingFields(d).length === 0 && d.items.length > 0;

/** Catalog references used by the deterministic estimator. */
export interface EstimatorCatalog {
  bartender: string;
  dj: string;
  sparkling: string;
  ice: string;
  tonic: string;
  barCart: string;
}

/**
 * Deterministic needs estimate. Rules are explicit and shown to the user as assumptions;
 * they are prototype heuristics, not business decisions.
 * - 1 bartender per 40 guests, booked for the event duration (hourly line)
 * - 1 bottle of sparkling per 5 guests, 10 lb ice per 10 guests, 1 tonic pack per 15 guests
 * - DJ and bar cart only when requested
 */
export function estimateEventNeeds(
  guestCount: number,
  durationHours: number,
  refs: EstimatorCatalog,
  opts: { dj?: boolean; barCart?: boolean } = {}
): { items: EventDraftItem[]; assumptions: string[] } {
  const g = Math.max(1, Math.floor(guestCount));
  const h = Math.max(1, Math.floor(durationHours));
  const bartenders = Math.ceil(g / 40);
  const items: EventDraftItem[] = [
    { kind: "SERVICE", referenceId: refs.bartender, quantity: bartenders * h, note: `${bartenders}×${h}h` },
    { kind: "PRODUCT", referenceId: refs.sparkling, quantity: Math.ceil(g / 5) },
    { kind: "PRODUCT", referenceId: refs.ice, quantity: Math.ceil(g / 10) },
    { kind: "PRODUCT", referenceId: refs.tonic, quantity: Math.ceil(g / 15) },
  ];
  if (opts.dj) items.push({ kind: "SERVICE", referenceId: refs.dj, quantity: h, note: `${h}h` });
  if (opts.barCart) items.push({ kind: "RENTAL", referenceId: refs.barCart, quantity: 1 });
  return {
    items,
    assumptions: ["estimate.bartenderRatio", "estimate.drinksRatio", "estimate.iceRatio"],
  };
}

export interface QuoteLine {
  referenceId: string;
  title: string;
  quantity: number;
  unitPrice: Money;
  total: Money;
}

/** Quote is always recomputed from catalog prices, never from AI output (docs/11 trust boundaries). */
export function quoteEvent(
  items: readonly EventDraftItem[],
  catalog: (id: string) => CatalogItem | undefined
) {
  const lines: QuoteLine[] = [];
  const unknown: string[] = [];
  for (const it of items) {
    const c = catalog(it.referenceId);
    if (!c) {
      unknown.push(it.referenceId);
      continue;
    }
    lines.push({
      referenceId: c.id,
      title: c.title,
      quantity: it.quantity,
      unitPrice: c.price,
      total: multiply(c.price, it.quantity),
    });
  }
  return { lines, unknown, total: sum(lines.map((l) => l.total)) };
}

export const LA = "America/Los_Angeles";

/** Offset in minutes of `timeZone` from UTC at the given instant. */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return (asUtc - at.getTime()) / 60000;
}

/** Converts a wall-clock time in `timeZone` to a UTC Date (handles DST). */
export function zonedTimeToUtc(
  year: number,
  month0: number,
  day: number,
  hour: number,
  timeZone: string
): Date {
  const guess = new Date(Date.UTC(year, month0, day, hour));
  const first = new Date(guess.getTime() - offsetMinutes(guess, timeZone) * 60000);
  return new Date(guess.getTime() - offsetMinutes(first, timeZone) * 60000);
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/**
 * Rule-based stand-in for the Panther AI extraction adapter (no LLM in the prototype).
 * Extracts guest count, weekday, venue hint, theme and DJ request from free text.
 * Returns only what it found; everything else stays in missingFields.
 */
export function parseEventPrompt(text: string, now: Date) {
  const t = text.toLowerCase();
  const guests = /(\d{1,3})\s*(guests|people|personas|invitados|pax)?/.exec(t);
  const guestCount = guests?.[1] ? Math.min(500, Math.max(1, parseInt(guests[1], 10))) : undefined;
  let dayIndex = WEEKDAYS.findIndex((d) => t.includes(d));
  if (dayIndex < 0) dayIndex = WEEKDAYS_ES.findIndex((d) => t.includes(d));
  let dateTime: string | undefined;
  if (dayIndex >= 0) {
    const d = new Date(now);
    const delta = (dayIndex - d.getUTCDay() + 7) % 7 || 7;
    d.setUTCDate(d.getUTCDate() + delta);
    // Default start 20:00 local San Diego time (shown to the user as an assumption).
    dateTime = zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 20, LA).toISOString();
  }
  const venue = /rooftop|azotea/.test(t)
    ? "Rooftop"
    : /backyard|patio|jard[ií]n/.test(t)
      ? "Backyard"
      : /beach|playa/.test(t)
        ? "Beach"
        : undefined;
  const theme = /birthday|cumple/.test(t)
    ? "Birthday"
    : /wedding|boda/.test(t)
      ? "Wedding"
      : /corporate|empresa/.test(t)
        ? "Corporate"
        : undefined;
  const wantsDj = /\bdj\b|music|m[uú]sica|dance|baile/.test(t) || theme === "Birthday" || theme === "Wedding";
  return { guestCount, dateTime, venue, theme, wantsDj };
}
