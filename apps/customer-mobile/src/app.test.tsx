import { createMockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";

// Native-only module; the status bar is irrelevant in jsdom.
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const ROSE = "Sparkling Rosé, 750 ml";
const ICE = "Clear Ice Cubes, 10 lb";
const MIXOLOGIST = "Mixologist, hourly";

function setup() {
  const api = createMockApi({ seed: 1, latencyMs: 0 });
  const user = userEvent.setup();
  render(<App api={api} />);
  return { api, user };
}

const cartTab = (count: number) => screen.findByRole("tab", { name: `Cart, ${count} items` });

async function add(user: ReturnType<typeof userEvent.setup>, title: string, count: number) {
  await user.click(await screen.findByRole("button", { name: `Add ${title} to cart` }));
  await cartTab(count);
}

async function fillCart(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("tab", { name: "Delivery" }));
  await add(user, ROSE, 1);
  await add(user, ICE, 2);
  await user.click(screen.getByRole("button", { name: "Services" }));
  await add(user, MIXOLOGIST, 3);
}

describe("customer-mobile smoke (M2)", () => {
  it("FLOW-001: partial checkout keeps the unselected line and the order tracks to delivered", async () => {
    const { user } = setup();
    await fillCart(user);
    await user.click(await cartTab(3));
    await user.click(await screen.findByRole("checkbox", { name: `Include ${MIXOLOGIST} in checkout` }));
    expect(await screen.findByRole("button", { name: "Check out 2 selected" })).toBeInTheDocument();
    expect(screen.getByTestId("cart-subtotal")).toHaveTextContent("$41.00");
    await user.click(screen.getByTestId("checkout"));

    expect(await screen.findByTestId("checkout-total")).toHaveTextContent("$41.00");
    // Scheduled-time validation before placing the order
    await user.click(screen.getByTestId("when-scheduled"));
    await user.type(screen.getByLabelText("Date and time (San Diego)"), "2020-01-01 10:00");
    await user.click(screen.getByTestId("place-order"));
    expect(await screen.findByText("Pick a time in the future")).toBeInTheDocument();
    await user.click(screen.getByTestId("when-asap"));
    await user.click(screen.getByTestId("place-order"));

    expect(await screen.findByTestId("retained-notice")).toHaveTextContent(
      "1 line(s) stay in your cart for later."
    );
    await cartTab(1);
    await user.click(screen.getByTestId("view-orders"));
    const cards = await screen.findAllByTestId("order-card");
    expect(cards).toHaveLength(2);
    await user.click(cards[0]!);
    await screen.findByTestId("order-detail");
    for (let i = 0; i < 5; i++) await user.click(screen.getByTestId("order-advance"));
    await waitFor(() => expect(screen.getByTestId("order-state")).toHaveTextContent("Delivered"));
    expect(screen.queryByTestId("order-cancel")).toBeNull();
    expect(screen.getAllByTestId("timeline-done")).toHaveLength(6);
  });

  it("E2E-010: a declined card and an empty demo wallet change nothing; a good card succeeds", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Delivery" }));
    await add(user, ROSE, 1);
    await user.click(await cartTab(1));
    await user.click(await screen.findByTestId("checkout"));
    await user.click(await screen.findByTestId("pay-SIM_CARD_DECLINE"));
    await user.click(screen.getByTestId("place-order"));
    expect(
      await screen.findByText("The test card was declined. Your cart is unchanged.")
    ).toBeInTheDocument();
    await cartTab(1);
    await user.click(screen.getByTestId("retry-payment"));
    expect(await screen.findByText("Demo wallet credit: $0.00")).toBeInTheDocument();
    await user.click(await screen.findByTestId("pay-SIM_WALLET"));
    await user.click(screen.getByTestId("place-order"));
    expect(await screen.findByText(/doesn't cover this total/)).toBeInTheDocument();
    await cartTab(1);
    await user.click(screen.getByTestId("retry-payment"));
    await user.click(await screen.findByTestId("pay-SIM_CARD_OK"));
    await user.click(screen.getByTestId("place-order"));
    await screen.findByTestId("checkout-success");
    await cartTab(0);
  });

  it("stock drop at checkout requires an explicit customer choice", async () => {
    const { api, user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Delivery" }));
    await add(user, ROSE, 1);
    await add(user, ROSE, 2);
    await api.sim.injectFault("STOCK_DROP");
    await user.click(await cartTab(2));
    await user.click(await screen.findByTestId("checkout"));
    const issues = await screen.findByTestId("checkout-issues");
    expect(issues).toHaveTextContent(`${ROSE}: only 1 left (you asked for 2)`);
    expect(screen.queryByTestId("place-order")).toBeNull();
    await user.click(within(issues).getByRole("button", { name: "Use 1" }));
    await waitFor(() => expect(screen.queryByTestId("checkout-issues")).toBeNull());
    expect(screen.getByTestId("checkout-total")).toHaveTextContent("$32.00");
    await user.click(screen.getByTestId("place-order"));
    await screen.findByTestId("checkout-success");
  });

  it("FLOW-002: package wizard validates, quotes from the catalog and adds to cart", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Events" }));
    await user.click(await screen.findByRole("button", { name: "Customize package: Rooftop Night for 30" }));
    expect(await screen.findByLabelText("Guests")).toHaveValue("30");
    await user.click(screen.getByTestId("wz-next"));
    expect(await screen.findByText("Required")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Date and start time (San Diego)"), "2027-01-15 20:00");
    await user.click(screen.getByTestId("wz-next"));
    expect(await screen.findByTestId("wz-items")).toHaveTextContent(MIXOLOGIST);
    await user.click(screen.getByTestId("wz-next"));
    expect(await screen.findByTestId("wz-total")).toHaveTextContent("$1,156.00");
    await user.click(screen.getByTestId("wz-add"));
    await cartTab(19);
    expect(await screen.findByTestId("cart")).toBeInTheDocument();
  });

  it("FLOW-003: AI drafts, the customer approves, the planner opens with nothing in the cart", async () => {
    const { user } = setup();
    await user.click(await screen.findByTestId("entry-ai"));
    await user.click(await screen.findByTestId("ai-submit"));
    expect(await screen.findByText("Tell Panther a little about your event first.")).toBeInTheDocument();
    await user.type(
      screen.getByLabelText("Describe your event"),
      "Backyard birthday for 45 guests on Friday"
    );
    await user.click(screen.getByTestId("ai-submit"));
    const proposal = await screen.findByTestId("ai-proposal");
    expect(proposal).toHaveTextContent("45 guests");
    expect(proposal).toHaveTextContent("1 bartender per 40 guests");
    await user.click(within(proposal).getByRole("button", { name: "Approve and review in planner" }));
    await screen.findByTestId("from-ai");
    expect(screen.getByLabelText("Guests")).toHaveValue("45");
    expect(screen.getByLabelText("Venue")).toHaveValue("Backyard");
    await cartTab(0);
  });

  it("injected timeout shows an error and changes nothing; retry works", async () => {
    const { api, user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Delivery" }));
    await screen.findByRole("button", { name: `Add ${ICE} to cart` });
    await api.sim.injectFault("NEXT_REQUEST_TIMEOUT");
    await user.click(screen.getByRole("button", { name: `Add ${ICE} to cart` }));
    expect(await screen.findByTestId("toast")).toHaveTextContent("didn't respond");
    await cartTab(0);
    await add(user, ICE, 1);
  });

  it("item detail caps quantity at availability; back returns to the list", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Delivery" }));
    await user.click(await screen.findByRole("link", { name: "View details: Reserve Tequila Añejo" }));
    expect(await screen.findByTestId("item-detail")).toHaveTextContent("6 available");
    const plus = screen.getByRole("button", { name: "Increase quantity of Reserve Tequila Añejo" });
    for (let i = 0; i < 5; i++) await user.click(plus);
    expect(screen.getByTestId("detail-qty")).toHaveTextContent("6");
    expect(plus).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByTestId("detail-add"));
    await cartTab(6);
    await user.click(screen.getByTestId("back"));
    expect(await screen.findByTestId("catalog-delivery")).toBeInTheDocument();
  });

  it("switches copy to Spanish and shows empty states", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("tab", { name: "Orders" }));
    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
    await user.click(screen.getByTestId("language"));
    expect(await screen.findByRole("tab", { name: "Pedidos" })).toBeInTheDocument();
  });
});
