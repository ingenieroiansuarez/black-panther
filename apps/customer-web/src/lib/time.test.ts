import { describe, expect, it } from "vitest";
import { isoToLocalInput, localInputToIso } from "./time";

describe("San Diego time inputs", () => {
  it("round-trips across DST", () => {
    for (const v of ["2026-07-04T20:00", "2026-12-31T20:30", "2026-11-01T01:30"]) {
      expect(isoToLocalInput(localInputToIso(v)!)).toBe(v);
    }
    expect(localInputToIso("2026-11-07T20:00")).toBe("2026-11-08T04:00:00.000Z");
  });
  it("rejects malformed input", () => {
    expect(localInputToIso("tomorrow")).toBeNull();
    expect(isoToLocalInput(undefined)).toBe("");
  });
});
