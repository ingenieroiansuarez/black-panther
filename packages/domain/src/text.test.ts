import { describe, expect, it } from "vitest";
import { foldText, matchesSearch } from "./text";

describe("search text", () => {
  it("ignores case and accents in both directions", () => {
    expect(foldText("Rosé AÑEJO")).toBe("rose anejo");
    expect(matchesSearch("Sparkling Rosé, 750 ml", "rose")).toBe(true);
    expect(matchesSearch("Sparkling Rose", "ROSÉ")).toBe(true);
    expect(matchesSearch("Reserve Tequila Añejo", "anejo")).toBe(true);
  });

  it("needs every word, in any order", () => {
    expect(matchesSearch("Reserve Tequila Añejo", "tequila reserve")).toBe(true);
    expect(matchesSearch("Reserve Tequila Añejo", "tequila blanco")).toBe(false);
  });

  it("an empty query matches everything", () => {
    expect(matchesSearch("Anything", "  ")).toBe(true);
  });
});
