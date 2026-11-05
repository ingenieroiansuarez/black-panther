import { ACTOR, createMockApi, stepOtherActors, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";

// Native-only module; the status bar is irrelevant in jsdom.
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));

/** Places a delivery order and plays partners + dispatcher until Driver A has an offer. */
async function worldWithOffer() {
  const api = createMockApi({ seed: 1, latencyMs: 0, now: () => new Date("2026-11-05T20:00:00Z") });
  await api.ops(ACTOR.orgAdmin).sim.placeDemoOrder("DELIVERY");
  for (let i = 0; i < 8; i++) await stepOtherActors(api, ["DRIVER"]);
  return api;
}

function setup(api: MockApi) {
  const user = userEvent.setup();
  render(<App api={api} />);
  return user;
}

describe("driver-mobile (M3)", () => {
  it("E2E-001 driver leg: accept offer, pickup check, simulated recipient check, delivered", async () => {
    const api = await worldWithOffer();
    const user = setup(api);
    const offers = await screen.findAllByTestId("offer");
    expect(offers.length).toBeGreaterThan(0);
    expect(offers[0]).toHaveTextContent("100 Test Fixture Way");
    await user.click(within(offers[0]!).getByTestId("offer-accept"));

    const job = await screen.findByTestId("active-job");
    // Availability can't be switched off mid-job.
    expect(screen.getByRole("switch")).toBeDisabled();
    await user.click(await within(job).findByTestId("job-arrive-pickup"));
    await user.click(await screen.findByTestId("job-pickup"));
    expect(await screen.findByText("Add a short note about the pickup check")).toBeInTheDocument();
    await user.type(screen.getByTestId("pickup-note"), "Sealed, 2 bottles");
    await user.click(screen.getByTestId("job-pickup"));
    await user.click(await screen.findByTestId("job-depart"));
    await user.click(await screen.findByTestId("job-arrive-dropoff"));
    expect(
      await screen.findByText("Simulated adapter only. Never photograph or record a real ID.")
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("job-pass"));
    expect(await screen.findByText("Delivery completed")).toBeInTheDocument();

    await user.click(screen.getByTestId("tab-history"));
    expect(await screen.findAllByTestId("history-item")).toHaveLength(1);
    const orders = await api.listOrders();
    expect(orders.filter((o) => o.state === "FULFILLED")).toHaveLength(1);
  });

  it("failed recipient check leads to a return; exceptions need a reason", async () => {
    const api = await worldWithOffer();
    const user = setup(api);
    await user.click((await screen.findAllByTestId("offer-accept"))[0]!);
    await user.click(await screen.findByTestId("job-arrive-pickup"));
    await user.type(await screen.findByTestId("pickup-note"), "ok");
    await user.click(screen.getByTestId("job-pickup"));
    await user.click(await screen.findByTestId("job-depart"));
    await user.click(await screen.findByTestId("job-report"));
    await user.click(screen.getByTestId("job-report-send"));
    expect(screen.getByText("A reason is required")).toBeInTheDocument();
    await user.click(screen.getByText("Cancel"));
    await user.click(screen.getByTestId("job-arrive-dropoff"));
    await user.click(await screen.findByTestId("job-fail"));
    expect(await screen.findByTestId("failed-reason")).toHaveTextContent(
      "Recipient check failed (simulated)"
    );
    await user.click(screen.getByTestId("job-return"));
    await user.click(await screen.findByTestId("job-returned"));
    await user.click(screen.getByTestId("tab-history"));
    expect(await screen.findByTestId("history-item")).toHaveTextContent("Returned");
  });

  it("offline driver gets a hint, other drivers' offers stay hidden, and errors offer retry", async () => {
    const api = await worldWithOffer();
    const user = setup(api);
    await screen.findAllByTestId("offer");
    await user.click(screen.getByTestId("switch-driver"));
    expect(await screen.findByTestId("driver-name")).toHaveTextContent("Driver B");
    expect(await screen.findByTestId("go-online")).toBeInTheDocument();
    expect(screen.queryByTestId("offer")).not.toBeInTheDocument();
    await user.click(screen.getByRole("switch"));
    await waitFor(() => expect(screen.queryByTestId("go-online")).not.toBeInTheDocument());

    await api.ops(ACTOR.orgAdmin).sim.injectFault("NEXT_REQUEST_TIMEOUT");
    await user.click(screen.getByTestId("tab-history"));
    expect(await screen.findByTestId("error-state", {}, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByTestId("retry"));
    expect(await screen.findByText("No finished deliveries yet")).toBeInTheDocument();
  });
});

describe("driver-mobile (M5.3b)", () => {
  it("history shows delivery counts with an honest pay note; profile shows status, permissions and help", async () => {
    const api = createMockApi({ seed: 1, latencyMs: 0, now: () => new Date("2026-11-05T20:00:00Z") });
    const user = setup(api);
    await user.click(await screen.findByTestId("tab-history"));
    expect(await screen.findByTestId("summary-delivered")).toHaveTextContent("Delivered: 0");
    expect(screen.getByTestId("earnings")).toHaveTextContent("Pay is not calculated in the prototype");

    await user.click(screen.getByTestId("tab-profile"));
    expect(await screen.findByTestId("profile-status")).toHaveTextContent("You are online");
    expect(screen.getByTestId("profile-permissions")).toHaveTextContent("Go online or offline");
    expect(screen.getByTestId("profile-help")).toHaveTextContent("Report a problem");
    await user.click(screen.getByTestId("profile-language"));
    expect(await screen.findByText("Perfil y ajustes")).toBeInTheDocument();
  });
});
