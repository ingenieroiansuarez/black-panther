import { ACTORS, CATALOG, PROVIDERS, SEED_ADDRESSES } from "@bp/api-client";

/** Ids every backend shares (seed data) stay as they are; others become their order of appearance. */
const SEED_IDS = new Set<string>([
  ...ACTORS.map((a) => a.id),
  ...PROVIDERS.map((p) => p.id),
  ...CATALOG.map((c) => c.id),
  ...SEED_ADDRESSES.map((a) => a.id),
  "f0000000-0000-4000-8000-000000000998",
  "f0000000-0000-4000-8000-000000000999",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function normalize(value: unknown): unknown {
  const ids = new Map<string, string>();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, walk((v as Record<string, unknown>)[k])])
      );
    if (typeof v === "string" && UUID.test(v) && !SEED_IDS.has(v.toLowerCase())) {
      if (!ids.has(v)) ids.set(v, `id#${ids.size + 1}`);
      return ids.get(v);
    }
    if (typeof v === "string" && TIME.test(v)) return "<time>";
    return v;
  };
  return walk(value);
}
