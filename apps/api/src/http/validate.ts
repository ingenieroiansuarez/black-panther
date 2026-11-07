import type { ZodType, ZodTypeDef } from "zod";
import { ApiError } from "./errors";

/** Parses untrusted input with a contract schema; failures are VALIDATION_FAILED naming the fields, never echoing values. */
export function parseInput<T>(schema: ZodType<T, ZodTypeDef, unknown>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields = [...new Set(r.error.issues.map((i) => i.path.join(".") || "(body)"))];
  throw new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid", { fields });
}
