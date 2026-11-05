import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  AdminProfileView,
  CatalogView,
  DriverDetailView,
  DriversView,
  OpsProvider,
  OpsShell,
  PartnerDetailView,
  PartnersView,
  PlatformAnalyticsView,
  ProviderNotificationsView,
  ScenarioRunnerView,
  SystemView,
  UserDetailView,
  UsersView,
} from "./index";

const NOW = new Date("2026-11-05T20:00:00Z");
const HARBOR = "a1f2c3d4-0000-4000-8000-000000000001";
const world = () => createMockApi({ now: () => NOW });

function mount(api: MockApi, actorIds: string[], view: ReactNode) {
  return render(
    <OpsProvider storageKey={`test.${Math.random()}`} actorIds={actorIds} api={api}>
      <OpsShell titleKey="ops.app.admin" nav={[]} pathname="/" ownRoles={[]}>
        {view}
      </OpsShell>
    </OpsProvider>
  );
}

async function orderReady(api: MockApi) {
  await api.addToCart(ITEM.sparkling, 1);
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    "admin-create"
  );
  const done = await api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    "admin-confirm"
  );
  const id = done.orderIds[0]!;
  const harbor = api.ops(ACTOR.partnerHarbor);
  await harbor.acceptOrder(id);
  await harbor.startPreparing(id);
  await harbor.markReady(id);
  return id;
}

describe("admin screens (M5.3b)", () => {
  it("dispatcher sees drivers and a driver's jobs, and a notification for the delivery that needs one", async () => {
    const api = world();
    const orderId = await orderReady(api);
    await api.ops(ACTOR.driverA).setAvailability(true);
    mount(
      api,
      [ACTOR.dispatcher],
      <>
        <ProviderNotificationsView emptyBodyKey="ops.notify.platformEmptyBody" />
        <DriversView />
        <DriverDetailView id={ACTOR.driverA} />
      </>
    );
    const n = await screen.findByTestId("notification");
    expect(n).toHaveTextContent(`is ready and needs a driver`);
    expect(within(n).getByRole("link")).toHaveAttribute("href", "/dispatch");
    const row = await screen.findByTestId(`driver-${ACTOR.driverA}`);
    expect(row).toHaveTextContent("Online");
    expect(within(row).getByRole("link")).toHaveAttribute("href", `/drivers/${ACTOR.driverA}`);
    expect(await screen.findByTestId("driver-detail")).toBeInTheDocument();
    expect(screen.getByText("No jobs yet.")).toBeInTheDocument();
    expect(orderId).toBeTruthy();
  });

  it("org admin browses partners, moderates a listing and reads users and permissions", async () => {
    const api = world();
    mount(
      api,
      [ACTOR.orgAdmin],
      <>
        <PartnersView />
        <PartnerDetailView id={HARBOR} />
        <UsersView />
        <UserDetailView id={ACTOR.partnerHarbor} />
        <AdminProfileView />
      </>
    );
    const partner = await screen.findByTestId(`partner-${HARBOR}`);
    expect(partner).toHaveTextContent("Harbor Cellars");
    expect(await screen.findByTestId("partner-team")).toHaveTextContent("Harbor Cellars");
    const card = await screen.findByTestId(`listing-${ITEM.sparkling}`);
    expect(within(card).queryByTestId("listing-price")).toBeNull();
    await userEvent.click(within(card).getByTestId("listing-toggle"));
    await waitFor(() => expect(screen.getByTestId(`listing-${ITEM.sparkling}`)).toHaveTextContent("Hidden"));
    expect((await api.listCatalog()).some((c) => c.id === ITEM.sparkling)).toBe(false);

    const users = await screen.findByTestId("users-list");
    const all = within(users).getAllByTestId("user-row").length;
    await userEvent.selectOptions(screen.getByTestId("user-filter"), "DRIVER");
    expect(within(users).getAllByTestId("user-row").length).toBeLessThan(all);
    expect(await screen.findByTestId("user-permissions")).toHaveTextContent("Change prices and visibility");
    expect(screen.getByTestId("profile-permissions")).toHaveTextContent("Hide or show any listing");
  });

  it("metrics count the world; scenarios and system explain the in-browser mode", async () => {
    const api = world();
    await orderReady(api);
    mount(
      api,
      [ACTOR.orgAdmin],
      <>
        <PlatformAnalyticsView />
        <ScenarioRunnerView />
        <SystemView />
      </>
    );
    expect(await screen.findByTestId("m-orders")).toHaveTextContent("1");
    expect(screen.getByTestId("m-open")).toHaveTextContent("1");
    expect(screen.getByTestId("scenarios-local")).toHaveTextContent("pnpm dev:sim");
    expect(screen.getByTestId("system-health")).toHaveTextContent("In this browser");
    expect(screen.getByTestId("integrations")).toHaveTextContent("Not connected");
    expect(screen.getByTestId("system-languages")).toHaveTextContent("ES");
  });

  it("roles without the permission are refused each admin page", async () => {
    const api = world();
    mount(
      api,
      [ACTOR.dispatcher],
      <>
        <PartnersView />
        <UsersView />
        <ScenarioRunnerView />
        <SystemView />
        <CatalogView />
      </>
    );
    expect(await screen.findAllByTestId("view-forbidden")).toHaveLength(5);
  });
});

describe("admin reuse of provider views (review fix)", () => {
  it("platform roles see orders and bookings without provider-only controls", async () => {
    const { BookingsView, PartnerOrderDetailView } = await import("./index");
    const api = world();
    await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("BARTENDER");
    await api.addToCart(ITEM.sparkling, 1);
    const cart = await api.getCart();
    const cs = await api.createCheckout(
      { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
      "ro-create"
    );
    const done = await api.confirmCheckout(
      cs.id,
      {
        addressId: SEED_ADDRESSES[0]!.id,
        window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
        paymentMethod: "SIM_CARD_OK",
      },
      "ro-confirm"
    );
    mount(
      api,
      [ACTOR.orgAdmin],
      <>
        <BookingsView />
        <PartnerOrderDetailView id={done.orderIds[0]!} backHref="/orders" />
      </>
    );
    expect(await screen.findByTestId("order-detail")).toBeInTheDocument();
    expect(screen.queryByTestId("order-accept")).toBeNull();
    expect(screen.queryByTestId("order-reject")).toBeNull();
    expect((await screen.findAllByTestId(/^booking-/)).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("bk-accept")).toBeNull();
    expect(screen.queryByTestId("bk-decline")).toBeNull();
  });
});
