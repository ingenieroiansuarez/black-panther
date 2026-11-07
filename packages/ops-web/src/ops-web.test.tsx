import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  BookingsView,
  DispatchView,
  EventsView,
  InventoryView,
  JournalView,
  OpsProvider,
  OpsShell,
  OverviewView,
  PartnerOrdersView,
  stepOtherActors,
  SupportView,
  parseAmount,
} from "./index";

const NOW = new Date("2026-11-05T20:00:00Z");
const world = () => createMockApi({ now: () => NOW });

function mount(
  api: MockApi,
  actorIds: string[],
  view: ReactNode,
  ownRoles: Parameters<typeof OpsShell>[0]["ownRoles"] = []
) {
  return render(
    <OpsProvider storageKey={`test.${Math.random()}`} actorIds={actorIds} api={api}>
      <OpsShell
        titleKey="ops.app.partners"
        nav={[{ href: "/", labelKey: "ops.nav.orders" }]}
        pathname="/"
        ownRoles={ownRoles}
      >
        {view}
      </OpsShell>
    </OpsProvider>
  );
}

describe("ops web kit", () => {
  it("partner works an order through preparation; a stale second tab gets VERSION_CONFLICT", async () => {
    const api = world();
    const orders = await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    const rose = orders.find((o) => o.lines.some((l) => l.itemId === ITEM.sparkling))!;
    mount(api, [ACTOR.partnerHarbor, ACTOR.partnerGaslamp], <PartnerOrdersView />);
    const card = await screen.findByTestId(`order-${rose.id}`);
    // Only Harbor's own order is visible to Harbor staff.
    expect(screen.getAllByTestId(/^order-[0-9a-f-]{36}$/)).toHaveLength(1);

    // Another tab accepts first; this tab's button still carries the old version.
    await api.ops(ACTOR.partnerHarbor).acceptOrder(rose.id, rose.version);
    await userEvent.click(within(card).getByTestId("order-accept"));
    expect(await screen.findByText(/Someone else changed this first/)).toBeInTheDocument();
    // The refresh shows the newer record and the next step.
    await userEvent.click(await within(card).findByTestId("order-prepare"));
    await userEvent.click(await within(card).findByTestId("order-ready"));
    expect(await within(card).findByTestId("order-delivery")).toHaveTextContent("Waiting for a driver");
  });

  it("rejecting requires a reason and switching actor never shows the other org's orders", async () => {
    const api = world();
    await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    mount(api, [ACTOR.partnerHarbor, ACTOR.partnerGaslamp], <PartnerOrdersView />);
    const harborCard = (await screen.findAllByTestId(/^order-[0-9a-f-]{36}$/))[0]!;
    await userEvent.click(within(harborCard).getByTestId("order-reject"));
    await userEvent.click(within(harborCard).getByTestId("order-reject-confirm"));
    expect(within(harborCard).getByText("A reason is required")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.partnerGaslamp);
    await waitFor(() => expect(screen.queryByTestId(harborCard.dataset.testid!)).not.toBeInTheDocument());
    expect(await screen.findAllByTestId(/^order-[0-9a-f-]{36}$/)).toHaveLength(1);
  });

  it("inventory validates input and saves with the read version", async () => {
    const api = world();
    mount(api, [ACTOR.partnerHarbor], <InventoryView />);
    const row = await screen.findByTestId(`inv-${ITEM.sparkling}`);
    const input = within(row).getByTestId("inv-input");
    await userEvent.clear(input);
    await userEvent.type(input, "-3");
    await userEvent.click(within(row).getByTestId("inv-save"));
    expect(within(row).getByText("Enter a whole number from 0 to 9999")).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, "7");
    await userEvent.click(within(row).getByTestId("inv-save"));
    await waitFor(async () => expect((await api.getItem(ITEM.sparkling)).available).toBe(7));
    expect(await screen.findByText("Stock updated")).toBeInTheDocument();
  });

  it("professional accepts one request and a conflicting one is refused by the adapter", async () => {
    const api = world();
    const admin = api.ops(ACTOR.orgAdmin);
    await admin.sim.placeDemoOrder("BARTENDER");
    await admin.sim.placeDemoOrder("BARTENDER");
    mount(api, [ACTOR.bartender1], <BookingsView />);
    const requests = await screen.findByTestId("bk-requests");
    const [first, second] = within(requests).getAllByTestId("bk-accept");
    await userEvent.click(first!);
    await waitFor(() =>
      expect(within(screen.getByTestId("bk-upcoming")).getAllByTestId("bk-checkin")).toHaveLength(1)
    );
    await userEvent.click(
      second!.isConnected ? second! : within(screen.getByTestId("bk-requests")).getByTestId("bk-accept")
    );
    expect(await screen.findByText("That overlaps another confirmed booking.")).toBeInTheDocument();
  });

  it("dispatcher offers and reassigns; support agent sees the board read-only", async () => {
    const api = world();
    const admin = api.ops(ACTOR.orgAdmin);
    await admin.sim.placeDemoOrder("DELIVERY");
    // Partners prepare both orders without touching the dispatcher.
    for (let i = 0; i < 6; i++) await stepOtherActors(api, ["DISPATCHER", "DRIVER"]);
    await api.ops(ACTOR.driverB).setAvailability(true);
    mount(api, [ACTOR.dispatcher, ACTOR.support], <DispatchView />, ["DISPATCHER"]);
    const cards = await screen.findAllByTestId(/^delivery-/);
    expect(cards).toHaveLength(2);
    await userEvent.click(within(cards[0]!).getByTestId("dsp-offer"));
    expect(await within(cards[0]!).findByTestId("dsp-current")).toHaveTextContent("Offered to Driver A");
    await userEvent.click(within(cards[0]!).getByTestId("dsp-offer"));
    expect(await within(cards[0]!).findByTestId("dsp-current")).toHaveTextContent("Offered to Driver B");
    expect(within(cards[0]!).getByTestId("dsp-history")).toHaveTextContent("Rev 1: Driver A · revoked");

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.support);
    await screen.findAllByTestId(/^delivery-/);
    expect(screen.queryByTestId("dsp-offer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("drivers")).not.toBeInTheDocument();
  });

  it("service error shows retry; the simulation console runs the storyboard into the journal and overview", async () => {
    const api = world();
    mount(api, [ACTOR.dispatcher], <OverviewView />, ["DISPATCHER"]);
    expect(await screen.findByTestId("stat-open")).toHaveTextContent("0");
    await userEvent.click(screen.getByTestId("sim-demo-delivery"));
    await waitFor(() => expect(screen.getByTestId("stat-open")).toHaveTextContent("2"));
    await userEvent.click(screen.getByTestId("sim-step"));
    expect(await screen.findByText(/Partner Store \d .*: order.accepted/)).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("sim-fault"));
    await screen.findByText("Simulation updated");
    // The next call (advancing the clock) times out: an honest error, nothing changed.
    await userEvent.click(screen.getByTestId("sim-advance"));
    expect(await screen.findByText(/The service didn't respond/)).toBeInTheDocument();
    expect((await api.ops(ACTOR.orgAdmin).sim.clock()).offsetMinutes).toBe(0);
  });

  it("journal lists events newest first and view errors offer a retry", async () => {
    const api = world();
    await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    await api.ops(ACTOR.orgAdmin).sim.injectFault("NEXT_REQUEST_TIMEOUT");
    mount(api, [ACTOR.support], <JournalView />);
    expect(await screen.findByTestId("view-error", {}, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("view-retry"));
    const table = await screen.findByTestId("journal");
    const seqs = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) => Number(r.firstElementChild!.textContent));
    expect(seqs.length).toBeGreaterThan(2);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
  });
});

async function checkout(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-checkout-create`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-checkout-confirm`
  );
}

describe("M5 ops views", () => {
  it("partner reports an unavailable item; preparation is blocked until the customer answers", async () => {
    const api = world();
    await api.addToCart(ITEM.sparkling, 2);
    const done = await checkout(api, "sub");
    const id = done.orderIds[0]!;
    mount(api, [ACTOR.partnerHarbor], <PartnerOrdersView />);
    const card = await screen.findByTestId(`order-${id}`);
    await userEvent.click(within(card).getByTestId("order-accept"));
    await userEvent.click(await within(card).findByTestId("order-shortage"));
    await userEvent.click(within(card).getByTestId("shortage-send"));
    expect(within(card).getByText("A reason is required")).toBeInTheDocument();
    await userEvent.type(within(card).getByTestId("shortage-reason"), "Shelf empty");
    await userEvent.click(within(card).getByTestId("shortage-send"));
    expect(await within(card).findByTestId("order-substitution")).toHaveTextContent(
      "Waiting for the customer: Sparkling Rosé, 750 ml → Brut Cava, 750 ml"
    );
    expect(within(card).getByTestId("order-sub-blocked")).toBeInTheDocument();
    expect(within(card).queryByTestId("order-prepare")).toBeNull();
    expect(within(card).queryByTestId("order-shortage")).toBeNull();
  });

  it("org admin approves a change with its impact; support sees events read-only; dispatcher is refused", async () => {
    const api = world();
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(d.id);
    await checkout(api, "ev");
    const [event] = await api.listEvents();
    await api.proposeEventRevision(event!.id, {
      baseVersion: 1,
      details: { ...event!.details, guestCount: 40 },
      note: "Ten more friends",
    });

    mount(api, [ACTOR.orgAdmin, ACTOR.support, ACTOR.dispatcher], <EventsView />);
    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.orgAdmin);
    const pending = await screen.findByTestId("revisions-pending");
    expect(within(pending).getByTestId("revision-impact")).toHaveTextContent("Guests +10");
    await userEvent.click(within(pending).getByTestId("revision-reject"));
    expect(within(pending).getByText("A reason is required")).toBeInTheDocument();
    await userEvent.click(within(pending).getByTestId("revision-approve"));
    expect(await screen.findByText("Change applied.")).toBeInTheDocument();
    expect(await screen.findByTestId("revisions-pending-empty")).toBeInTheDocument();
    expect((await api.getEvent(event!.id)).details.guestCount).toBe(40);
    await userEvent.click(screen.getByTestId("event-advance-PREPARING"));
    expect(await screen.findByTestId("event-advance-LIVE")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.support);
    expect(await screen.findByTestId("events-readonly")).toBeInTheDocument();
    await screen.findByTestId("events-list");
    expect(screen.queryByTestId("event-advance-LIVE")).toBeNull();

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.dispatcher);
    expect(await screen.findByTestId("view-forbidden")).toBeInTheDocument();
  });

  it("the events team answers the organizer's chat; support reads it without a reply box", async () => {
    const api = world();
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(d.id);
    await checkout(api, "chat");
    const [event] = await api.listEvents();
    await api.postEventMessage(event!.id, "Can we start at 7?");

    mount(api, [ACTOR.orgAdmin, ACTOR.support], <EventsView />);
    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.orgAdmin);
    const box = await screen.findByTestId("event-messages");
    await userEvent.click(within(box).getByText("Messages with the organizer (1)"));
    expect(within(box).getByTestId("event-msg-ORGANIZER")).toHaveTextContent("Can we start at 7?");
    await userEvent.click(within(box).getByTestId("event-reply-send"));
    expect(within(box).getByText("Required")).toBeInTheDocument();
    await userEvent.type(within(box).getByTestId("event-reply"), "Yes, 7 works");
    await userEvent.click(within(box).getByTestId("event-reply-send"));
    expect(await within(box).findByTestId("event-msg-TEAM")).toHaveTextContent("Yes, 7 works");
    expect((await api.listEventMessages(event!.id)).map((m) => m.author)).toEqual(["ORGANIZER", "TEAM"]);

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.support);
    expect(await screen.findByTestId("events-readonly")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("event-reply")).toBeNull());
  });

  it("the events team cancels an event with a reason and a second confirmation; its orders are refunded", async () => {
    const api = world();
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(d.id);
    await checkout(api, "cancel");
    const [event] = await api.listEvents();

    mount(api, [ACTOR.orgAdmin, ACTOR.support], <EventsView />);
    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.orgAdmin);
    const box = await screen.findByTestId("event-cancel");
    await userEvent.click(within(box).getByText("Cancel event", { selector: "summary" }));
    await userEvent.click(within(box).getByTestId("event-cancel-submit"));
    expect(within(box).getByText("A reason is required")).toBeInTheDocument();
    await userEvent.type(within(box).getByTestId("event-cancel-reason"), "Venue closed");
    await userEvent.click(within(box).getByTestId("event-cancel-submit"));
    expect(within(box).getByTestId("event-cancel-warning")).toHaveTextContent(
      `This cancels and refunds up to ${event!.orderIds.length} order(s).`
    );
    expect((await api.getEvent(event!.id)).state).toBe("CONFIRMED");
    await userEvent.click(within(box).getByText("Yes, cancel the event"));
    expect(await screen.findByText("Event cancelled. Its orders were refunded.")).toBeInTheDocument();
    expect((await api.getEvent(event!.id)).state).toBe("CANCELLED");
    for (const id of event!.orderIds) expect((await api.getOrder(id)).state).toBe("CANCELLED");
    await waitFor(() => expect(screen.queryByTestId("event-cancel")).toBeNull());

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.support);
    await screen.findByTestId("events-list");
    expect(screen.queryByTestId("event-cancel")).toBeNull();
  });

  it("support assigns, replies and resolves with a credit capped at the order total", async () => {
    const api = world();
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkout(api, "tk");
    const tk = await api.openTicket({ orderId: done.orderIds[0]!, message: "A bottle arrived broken" });
    mount(api, [ACTOR.support, ACTOR.dispatcher], <SupportView />);
    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.support);
    await userEvent.click(await screen.findByTestId(`ticket-${tk.id}`));
    const detail = await screen.findByTestId("ticket-detail");
    expect(within(detail).getByText(/Needs a person/)).toBeInTheDocument();
    await userEvent.click(within(detail).getByTestId("ticket-assign"));
    const reply = await screen.findByTestId("ticket-reply");
    await userEvent.type(reply, "Sorry about that, checking now.");
    await userEvent.click(screen.getByTestId("ticket-reply-send"));
    await waitFor(async () => expect((await api.getTicket(tk.id)).state).toBe("WAITING_CUSTOMER"));

    await userEvent.selectOptions(await screen.findByTestId("ticket-action"), "CREDIT");
    await userEvent.type(screen.getByTestId("ticket-amount"), "99.00");
    await userEvent.type(screen.getByTestId("ticket-note"), "Broken in transit");
    await userEvent.click(screen.getByTestId("ticket-resolve"));
    expect(screen.getByText(/Enter an amount like 32.00/)).toBeInTheDocument();
    await userEvent.clear(screen.getByTestId("ticket-amount"));
    await userEvent.type(screen.getByTestId("ticket-amount"), "32");
    await userEvent.click(screen.getByTestId("ticket-resolve"));
    expect(await screen.findByTestId("ticket-resolution")).toHaveTextContent("A credit of $32.00");
    expect((await api.getTicket(tk.id)).state).toBe("RESOLVED");

    await userEvent.selectOptions(screen.getByTestId("actor-select"), ACTOR.dispatcher);
    expect(await screen.findByTestId("view-forbidden")).toBeInTheDocument();
  });

  it("parses credit amounts strictly", () => {
    expect(parseAmount("32")).toBe(3200);
    expect(parseAmount("32.5")).toBe(3250);
    expect(parseAmount("0.01")).toBe(1);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });
});

describe("QA pass: reloads keep the portal's language and actor", () => {
  it("the chosen language survives a reload", async () => {
    const api = world();
    const first = mount(api, [ACTOR.partnerHarbor], <PartnerOrdersView />);
    await userEvent.selectOptions(await screen.findByTestId("locale-select"), "es");
    expect(await screen.findByText("Saltar al contenido principal")).toBeInTheDocument();
    first.unmount();
    mount(api, [ACTOR.partnerHarbor], <PartnerOrdersView />);
    expect(await screen.findByText("Saltar al contenido principal")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("es");
    localStorage.removeItem("bp.locale");
  });

  it("after a reload no query runs as the default actor before the saved one is restored", async () => {
    const api = world();
    await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
    sessionStorage.setItem("test.restore.actor", ACTOR.partnerGaslamp);
    const calls: string[] = [];
    const spied = Object.create(api) as MockApi;
    spied.ops = (id: string) =>
      new Proxy(api.ops(id), {
        get(target, key, receiver) {
          const v = Reflect.get(target, key, receiver) as unknown;
          if (typeof v !== "function") return v;
          return (...args: unknown[]) => {
            calls.push(id);
            return (v as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
    render(
      <OpsProvider
        storageKey="test.restore"
        actorIds={[ACTOR.partnerHarbor, ACTOR.partnerGaslamp]}
        api={spied}
      >
        <OpsShell titleKey="ops.app.partners" nav={[]} pathname="/" ownRoles={[]}>
          <PartnerOrdersView />
        </OpsShell>
      </OpsProvider>
    );
    await waitFor(() => expect(screen.getByTestId("actor-select")).toHaveValue(ACTOR.partnerGaslamp));
    await waitFor(() => expect(calls).toContain(ACTOR.partnerGaslamp));
    expect(calls).not.toContain(ACTOR.partnerHarbor);
    sessionStorage.removeItem("test.restore.actor");
  });
});
