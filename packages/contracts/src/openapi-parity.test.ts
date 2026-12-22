import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  AdjustInventory,
  CompleteDelivery,
  DecideSubstitution,
  DriverAvailability,
  InventoryPosition,
  NoteBody,
  OfferDelivery,
  ReasonBody,
  ReportShortage,
  AdvanceEvent,
  AgentTicketReply,
  DecideEventRevision,
  DraftFromPrompt,
  EventDraft,
  EventDraftItem,
  NewEventDraft,
  OpenTicket,
  MarkNotificationsRead,
  PostEventMessage,
  ProposeEventRevision,
  ResolveTicket,
  TicketMessageBody,
  SetEventTask,
  AddCartLine,
  Address,
  Booking,
  CheckoutSession,
  ConfirmCheckout,
  DecideCancellation,
  NewAddress,
  Order,
  OrderLine,
  OrderState,
  ResolveCheckoutIssue,
  TimeWindow,
  AuditEvent,
  BookingState,
  CheckoutState,
  CreateCheckoutSession,
  Delivery,
  DeliveryState,
  ErrorCode,
  HealthStatus,
  ItemAvailability,
  Me,
  Membership,
  Role,
  SessionGrant,
  SignInMethod,
  CreateSession,
  EventDetails,
  EventMessage,
  EventRecord,
  EventRevision,
  EventState,
  ItemKind,
  CatalogListing,
  Actor,
  Provider,
  Notification,
  NotificationFeed,
  OrderTracking,
  RevisionState,
  Substitution,
  SubstitutionState,
  SupportTicket,
  TicketState,
  TimelineEntry,
  Wallet,
  WalletEntry,
  OpsMetrics,
} from "./index";

const spec = parse(
  readFileSync(fileURLToPath(new URL("../../../contracts/openapi.yaml", import.meta.url)), "utf8")
);
const schemas = spec.components.schemas;

describe("Zod schemas stay in parity with contracts/openapi.yaml", () => {
  it("M6.7c2 metrics schema matches, down to its nested objects", () => {
    type Obj = { shape: Record<string, unknown> };
    const keys = (z: Obj) => Object.keys(z.shape).sort();
    const o = schemas.OpsMetrics;
    expect(keys(OpsMetrics)).toEqual([...o.required].sort());
    const http = (OpsMetrics.shape.http as unknown as { element: Obj }).element;
    expect(keys(http)).toEqual([...o.properties.http.items.required].sort());
    expect(keys(OpsMetrics.shape.events as unknown as Obj)).toEqual([...o.properties.events.required].sort());
    const outbox = OpsMetrics.shape.outbox as unknown as Obj;
    expect(keys(outbox)).toEqual([...o.properties.outbox.required].sort());
    const dead = (outbox.shape.recentDeadLetters as { element: Obj }).element;
    expect(keys(dead)).toEqual([...o.properties.outbox.properties.recentDeadLetters.items.required].sort());
  });

  it("ItemKind enum matches", () => {
    expect([...ItemKind.options].sort()).toEqual([...schemas.ItemKind.enum].sort());
  });

  it("CheckoutSession states match", () => {
    expect([...CheckoutState.options].sort()).toEqual(
      [...schemas.CheckoutSession.properties.state.enum].sort()
    );
  });

  it("CreateCheckoutSession has the same required fields and modes", () => {
    expect(Object.keys(CreateCheckoutSession.shape).sort()).toEqual(
      [...schemas.CreateCheckoutSession.required].sort()
    );
    expect(CreateCheckoutSession.shape.mode.options).toEqual(
      schemas.CreateCheckoutSession.properties.mode.enum
    );
  });

  it("M6.2 identity and availability schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    expect([...Role.options].sort()).toEqual([...schemas.Role.enum].sort());
    for (const [name, z] of Object.entries({
      Membership,
      Me,
      SessionGrant,
      ItemAvailability,
      CreateSession,
    })) {
      expect(required(z.shape), name).toEqual([...schemas[name].required].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
    expect(schemas.CreateSession.properties.provider.enum).toEqual([CreateSession.shape.provider.value]);
    expect(required(SignInMethod.shape)).toEqual([...schemas.SignInMethod.required].sort());
    expect(Object.keys(SignInMethod.shape).sort()).toEqual(Object.keys(schemas.SignInMethod.properties).sort());
    expect(schemas.SignInMethod.properties.provider.enum).toEqual([SignInMethod.shape.provider.value]);
  });

  it("M6.3 commerce schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    const objects = {
      AddCartLine,
      Address,
      Booking,
      CheckoutSession,
      ConfirmCheckout,
      DecideCancellation,
      NewAddress,
      Order,
      OrderLine,
      ResolveCheckoutIssue,
      TimeWindow,
    };
    for (const [name, z] of Object.entries(objects)) {
      expect(required(z.shape), name).toEqual([...schemas[name].required].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
    expect([...OrderState.options].sort()).toEqual([...schemas.OrderState.enum].sort());
    expect(schemas.ConfirmCheckout.properties.paymentMethod.enum).toEqual(
      ConfirmCheckout.shape.paymentMethod.options
    );
    expect(Object.keys(schemas.UpdateCartLine.properties).sort()).toEqual(["quantity", "selected"]);
  });

  it("M6.4 fulfillment schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    const objects = {
      AdjustInventory,
      CompleteDelivery,
      DriverAvailability,
      InventoryPosition,
      NoteBody,
      OfferDelivery,
      ReasonBody,
      ReportShortage,
      DecideSubstitution,
    };
    for (const [name, z] of Object.entries(objects)) {
      expect(required(z.shape), name).toEqual([...schemas[name].required].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
    expect(schemas.CompleteDelivery.properties.verification.enum).toEqual(
      CompleteDelivery.shape.verification.options
    );
    expect(schemas.DriverStatus.required.sort()).toEqual(["activeDeliveryId", "actor", "online"]);
  });

  it("M6.5a event schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    const objects = {
      AdvanceEvent,
      DraftFromPrompt,
      EventDraft,
      EventDraftItem,
      NewEventDraft,
      PostEventMessage,
      SetEventTask,
    };
    for (const [name, z] of Object.entries(objects)) {
      expect(required(z.shape), name).toEqual([...(schemas[name].required ?? [])].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
    expect(schemas.EventDraft.properties.source.enum).toEqual(EventDraft.shape.source.options);
    expect(schemas.EventDraft.properties.missingFields.items.enum).toEqual(
      EventDraft.shape.missingFields.element.options
    );
  });

  it("M6.5b revision schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    for (const [name, z] of Object.entries({ ProposeEventRevision, DecideEventRevision })) {
      expect(required(z.shape), name).toEqual([...(schemas[name].required ?? [])].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
  });

  it("M6.5c1 support schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    for (const [name, z] of Object.entries({ AgentTicketReply, OpenTicket, ResolveTicket, TicketMessageBody })) {
      expect(required(z.shape), name).toEqual([...(schemas[name].required ?? [])].sort());
      expect(Object.keys(z.shape).sort(), name).toEqual(Object.keys(schemas[name].properties).sort());
    }
    expect(schemas.ResolveTicket.properties.action.enum).toEqual(ResolveTicket.shape.action.options);
  });

  it("M6.5c3 notification schemas match", () => {
    expect(Object.keys(MarkNotificationsRead.shape)).toEqual(schemas.MarkNotificationsRead.required);
    expect(Object.keys(MarkNotificationsRead.shape)).toEqual(Object.keys(schemas.MarkNotificationsRead.properties));
  });

  it("HealthStatus matches", () => {
    expect(Object.keys(HealthStatus.shape).sort()).toEqual(
      Object.keys(schemas.HealthStatus.properties).sort()
    );
    expect(schemas.HealthStatus.required).toEqual(["status"]);
    expect(schemas.HealthStatus.properties.status.enum).toEqual([HealthStatus.shape.status.value]);
  });

  it("every documented error code in docs/06 is in the ErrorCode enum", () => {
    const doc = readFileSync(
      fileURLToPath(new URL("../../../docs/06_API_CONTRACTS.md", import.meta.url)),
      "utf8"
    );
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

  it("M5 substitution, event, revision and ticket schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    const pairs: Array<[{ options: readonly string[] }, string]> = [
      [SubstitutionState, "SubstitutionState"],
      [EventState, "EventState"],
      [RevisionState, "RevisionState"],
      [TicketState, "TicketState"],
    ];
    for (const [z, name] of pairs)
      expect([...z.options].sort(), name).toEqual([...schemas[name].enum].sort());
    for (const [z, name] of [
      [Substitution, "Substitution"],
      [EventDetails, "EventDetails"],
      [EventRecord, "EventRecord"],
      [EventRevision, "EventRevision"],
      [SupportTicket, "SupportTicket"],
    ] as const)
      expect(required(z.shape), name).toEqual([...schemas[name].required].sort());
    expect([...AuditEvent.shape.aggregateType.options].sort()).toEqual(
      [...schemas.AuditEvent.properties.aggregateType.enum].sort()
    );
  });

  it("M5.2 wallet, notification, timeline, chat and tracking schemas match", () => {
    const required = (shape: Record<string, { isOptional(): boolean }>) =>
      Object.entries(shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    for (const [z, name] of [
      [WalletEntry, "WalletEntry"],
      [Wallet, "Wallet"],
      [Notification, "Notification"],
      [NotificationFeed, "NotificationFeed"],
      [TimelineEntry, "TimelineEntry"],
      [EventMessage, "EventMessage"],
      [OrderTracking, "OrderTracking"],
      [CatalogListing, "CatalogListing"],
      [Actor, "Actor"],
      [Provider, "Provider"],
    ] as const)
      expect(required(z.shape), name).toEqual([...schemas[name].required].sort());
    expect([...Notification.shape.aggregateType.options].sort()).toEqual(
      [...schemas.Notification.properties.aggregateType.enum].sort()
    );
    expect([...TimelineEntry.shape.by.options].sort()).toEqual(
      [...schemas.TimelineEntry.properties.by.enum].sort()
    );
  });
});
