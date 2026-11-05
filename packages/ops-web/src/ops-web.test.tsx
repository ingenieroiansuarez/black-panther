import { ACTOR, ITEM, createMockApi, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  BookingsView,
  DispatchView,
  InventoryView,
  JournalView,
  OpsProvider,
  OpsShell,
  OverviewView,
  PartnerOrdersView,
  stepOtherActors,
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
