import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { AuditEvent, BookingState, CheckoutState, CreateCheckoutSession, Delivery, DeliveryState, ErrorCode, ItemKind } from "./index";

const spec = parse(readFileSync(fileURLToPath(new URL("../../../contracts/openapi.yaml", import.meta.url)), "utf8"));
const schemas = spec.components.schemas;

describe("Zod schemas stay in parity with contracts/openapi.yaml", () => {
  it("ItemKind enum matches", () => {
    expect([...ItemKind.options].sort()).toEqual([...schemas.ItemKind.enum].sort());
  });

  it("CheckoutSession states match", () => {
    expect([...CheckoutState.options].sort()).toEqual([...schemas.CheckoutSession.properties.state.enum].sort());
  });

  it("CreateCheckoutSession has the same required fields and modes", () => {
    expect(Object.keys(CreateCheckoutSession.shape).sort()).toEqual([...schemas.CreateCheckoutSession.required].sort());
    expect(CreateCheckoutSession.shape.mode.options).toEqual(schemas.CreateCheckoutSession.properties.mode.enum);
  });

  it("every documented error code in docs/06 is in the ErrorCode enum", () => {
    const doc = readFileSync(fileURLToPath(new URL("../../../docs/06_API_CONTRACTS.md", import.meta.url)), "utf8");
    const section = doc.split("## Error codes")[1] ?? "";
    const codes = [...section.matchAll(/`([A-Z_]+)`/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(5);
    for (const c of codes) expect(ErrorCode.options).toContain(c);
  });

  it("M3 delivery and booking states and audit/delivery fields match", () => {
    expect([...DeliveryState.options].sort()).toEqual([...schemas.DeliveryState.enum].sort());
    expect([...BookingState.options].sort()).toEqual([...schemas.BookingState.enum].sort());
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    expect(required(Delivery.shape)).toEqual([...schemas.Delivery.required].sort());
    expect(required(AuditEvent.shape)).toEqual([...schemas.AuditEvent.required].sort());
  });
});
