import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  AnalyticsView,
  BookingDetailView,
  CalendarView,
  CatalogView,
  OpsProvider,
  OpsShell,
  OrgSettingsView,
  PartnerDashboard,
  PartnerOrderDetailView,
  PartnerOrdersView,
  ProviderEventsView,
  ProviderNotificationsView,
  TeamView,
} from "./index";

const NOW = new Date("2026-11-05T20:00:00Z");
const world = () => createMockApi({ now: () => NOW });

function mount(api: MockApi, actorIds: string[], view: ReactNode) {
  return render(
    <OpsProvider storageKey={`test.${Math.random()}`} actorIds={actorIds} api={api}>
      <OpsShell titleKey="ops.app.partners" nav={[]} pathname="/" ownRoles={[]}>
        {view}
      </OpsShell>
    </OpsProvider>
  );
}

async function checkout(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create-key`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-confirm-key`
  );
}

describe("partner portal (M5.3a)", () => {
  it("dashboard counts link to stages; the queue filters by stage; the detail shows history", async () => {
    const api = world();
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkout(api, "dash");
    const orderId = done.orderIds[0]!;
    mount(
      api,
      [ACTOR.partnerHarbor],
      <>
        <PartnerDashboard />
        <PartnerOrdersView initialStage="history" />
      </>
    );
    expect(await screen.findByTestId("tile-incoming")).toHaveTextContent("1");
    expect(screen.getByTestId("tile-unread")).toHaveTextContent("1");
    expect(screen.getByTestId("tile-incoming").querySelector("a")).toHaveAttribute(
      "href",
      "/?stage=incoming"
    );
    expect(await screen.findByTestId("view-empty")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByTestId("order-filter"), "incoming");
    expect(await screen.findByTestId(`order-${orderId}`)).toBeInTheDocument();
  });

  it("order detail shows the full history and a not-found state", async () => {
    const api = world();
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkout(api, "detail");
    const orderId = done.orderIds[0]!;
    await api.ops(ACTOR.partnerHarbor).acceptOrder(orderId);
    const { unmount } = mount(api, [ACTOR.partnerHarbor], <PartnerOrderDetailView id={orderId} />);
    const history = await screen.findByTestId("order-history");
    expect(history).toHaveTextContent("Created · system");
    expect(history).toHaveTextContent("Accepted · provider");
    unmount();
    mount(api, [ACTOR.partnerGaslamp], <PartnerOrderDetailView id={orderId} />);
    expect(await screen.findByText("Order not found")).toBeInTheDocument();
  });

  it("catalog edits a price with validation and hides a listing from customers", async () => {
    const api = world();
    mount(api, [ACTOR.partnerHarbor], <CatalogView />);
    const card = await screen.findByTestId(`listing-${ITEM.sparkling}`);
    const price = within(card).getByTestId("listing-price");
    await userEvent.clear(price);
    await userEvent.type(price, "abc");
    await userEvent.click(within(card).getByTestId("listing-save"));
    expect(within(card).getByText(/Enter a price like 32.00/)).toBeInTheDocument();
    await userEvent.clear(price);
    await userEvent.type(price, "35.50");
    await userEvent.click(within(card).getByTestId("listing-save"));
    expect(await screen.findByText("Listing updated.")).toBeInTheDocument();
    await waitFor(async () => expect((await api.getItem(ITEM.sparkling)).price.minorUnits).toBe(3550));

    const fresh = await screen.findByTestId(`listing-${ITEM.sparkling}`);
    await userEvent.click(within(fresh).getByTestId("listing-toggle"));
    await waitFor(() => expect(screen.getByTestId(`listing-${ITEM.sparkling}`)).toHaveTextContent("Hidden"));
    expect((await api.listCatalog()).some((c) => c.id === ITEM.sparkling)).toBe(false);
  });

  it("notifications link to the order; team, analytics and organization render for the store", async () => {
    const api = world();
    await api.addToCart(ITEM.sparkling, 2);
    const done = await checkout(api, "feed");
    mount(
      api,
      [ACTOR.partnerHarbor],
      <>
        <ProviderNotificationsView />
        <TeamView />
        <AnalyticsView />
        <OrgSettingsView />
      </>
    );
    const n = await screen.findByTestId("notification");
    expect(within(n).getByRole("link")).toHaveAttribute("href", `/orders/${done.orderIds[0]}`);
    await userEvent.click(screen.getByTestId("notify-read-all"));
    await waitFor(() => expect(screen.getByTestId("notification")).toHaveAttribute("data-read", "true"));
    expect(await screen.findByTestId("team-list")).toHaveTextContent("Harbor Cellars");
    expect(screen.getByTestId("team-permissions")).toHaveTextContent("Change prices and visibility");
    expect(await screen.findByTestId("an-orders")).toHaveTextContent("1");
    expect(screen.getByTestId("an-top")).toHaveTextContent("Sparkling Rosé, 750 ml · 2");
    expect(screen.getByTestId("org-profile")).toHaveTextContent("Harbor Cellars (fictional)");
  });
});

describe("professional portal (M5.3a)", () => {
  it("calendar groups the booking by day; detail and events show the professional's part", async () => {
    const api = world();
    const d = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(d.id);
    await checkout(api, "pro");
    const [booking] = await api.ops(ACTOR.bartender1).listBookings();
    expect(booking).toBeDefined();
    mount(
      api,
      [ACTOR.bartender1],
      <>
        <CalendarView />
        <BookingDetailView id={booking!.id} />
        <ProviderEventsView />
      </>
    );
    expect(await screen.findAllByTestId("calendar-day")).toHaveLength(1);
    const detail = await screen.findByTestId("booking-detail");
    expect(detail).toHaveTextContent(booking!.title);
    const events = await screen.findByTestId("provider-events");
    expect(events).toHaveTextContent("Rooftop");
    expect(within(events).getByTestId("pevent-orders")).toHaveTextContent(booking!.title.split(",")[0]!);
    // A service order opens its booking, since the professional portal has no order page.
    expect(within(within(events).getByTestId("pevent-orders")).getAllByRole("link")[0]).toHaveAttribute(
      "href",
      `/bookings/${booking!.id}`
    );
  });

  it("a dispatcher is refused the catalog and provider events", async () => {
    const api = world();
    mount(
      api,
      [ACTOR.dispatcher],
      <>
        <CatalogView />
        <ProviderEventsView />
      </>
    );
    expect(await screen.findAllByTestId("view-forbidden")).toHaveLength(2);
  });
});
