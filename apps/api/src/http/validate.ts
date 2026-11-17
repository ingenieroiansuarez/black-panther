import type { ZodType, ZodTypeDef } from "zod";
import { ApiError } from "./errors";

/** Parses untrusted input with a contract schema; failures are VALIDATION_FAILED naming the fields, never echoing values. */
export function parseInput<T>(schema: ZodType<T, ZodTypeDef, unknown>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields = [...new Set(r.error.issues.map((i) => i.path.join(".") || "(body)"))];
  throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid", { fields });
}

/** `If-Match: 3` or `If-Match: "3"`: the record version the caller loaded. Optional unless `required`. */
export function ifMatchVersion(ifMatch: string | undefined, required: true): number;
export function ifMatchVersion(ifMatch: string | undefined, required?: false): number | undefined;
export function ifMatchVersion(ifMatch: string | undefined, required = false): number | undefined {
  if (ifMatch === undefined && !required) return undefined;
  const v = Number(ifMatch?.replace(/^W\//, "").replace(/"/g, "").trim());
  if (!ifMatch || !Number.isInteger(v) || v < 1)
    throw new ApiError("VALIDATION_FAILED", "If-Match must carry the version you loaded", {
      fields: ["If-Match"],
    });
  return v;
}
