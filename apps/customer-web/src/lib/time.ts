import { LA, zonedTimeToUtc } from "@bp/domain";

/** "2026-11-08T20:00" (San Diego wall clock, as used by <input type=datetime-local>) -> UTC ISO. */
export function localInputToIso(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const d = zonedTimeToUtc(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, LA);
  d.setUTCMinutes(d.getUTCMinutes() + +m[5]!);
  return d.toISOString();
}

/** UTC ISO -> "YYYY-MM-DDTHH:mm" in San Diego time for <input type=datetime-local>. */
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: LA,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}
