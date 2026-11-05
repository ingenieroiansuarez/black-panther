import { ACTOR, ITEM, SEED_ADDRESSES, createMockApi, type MockApi } from "@bp/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";

vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const CAVA = "Brut Cava, 750 ml";

async function checkoutAll(api: MockApi, key: string) {
  const cart = await api.getCart();
  const cs = await api.createCheckout(
    { cartId: cart.id, selectedLineIds: cart.lines.map((l) => l.id), mode: "COMBINED" },
    `${key}-create`
  );
  return api.confirmCheckout(
    cs.id,
    {
      addressId: SEED_ADDRESSES[0]!.id,
      window: { kind: "ASAP", timeZone: "America/Los_Angeles" },
      paymentMethod: "SIM_CARD_OK",
    },
    `${key}-confirm`
  );
}

function setup(api: MockApi) {
  const user = userEvent.setup();
  render(<App api={api} />);
  return user;
}

describe("customer-mobile M5.2 screens", () => {
  it("CM-027: the customer approves a substitute the partner proposed", async () => {
    const api = createMockApi({ seed: 1, latencyMs: 0 });
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(api, "m-sub");
    const harbor = api.ops(ACTOR.partnerHarbor);
    await harbor.acceptOrder(done.orderIds[0]!);
    await harbor.reportShortage(done.orderIds[0]!, ITEM.sparkling, "Last case was damaged");

    const user = setup(api);
    await user.click(await screen.findByRole("tab", { name: "Orders" }));
    await user.click((await screen.findAllByTestId("order-card"))[0]!);
    const panel = await screen.findByTestId("substitution");
    expect(within(panel).getByTestId("substitution-proposal")).toHaveTextContent(CAVA);
    await user.click(within(panel).getByTestId("substitution-approve"));
    await waitFor(() => expect(screen.getByTestId("order-detail")).toHaveTextContent(`1 × ${CAVA}`));
    expect(screen.queryByTestId("substitution")).toBeNull();
  });

  it("CM-032..034: help request, a support credit in the wallet, and the notification", async () => {
    const api = createMockApi({ seed: 1, latencyMs: 0 });
    await api.addToCart(ITEM.sparkling, 1);
    const done = await checkoutAll(api, "m-help");
    const orderId = done.orderIds[0]!;

    const user = setup(api);
    await user.click(await screen.findByTestId("account-link"));
    await user.click(await screen.findByTestId("account-support"));
    await user.click(await screen.findByTestId(`support-order-${orderId}`));
    await user.click(screen.getByTestId("support-submit"));
    expect(await screen.findByText("Required")).toBeInTheDocument();
    await user.type(screen.getByLabelText("What happened?"), "A bottle arrived broken");
    await user.click(screen.getByTestId("support-submit"));
    expect(await screen.findByTestId("msg-AI")).toHaveTextContent("can't issue refunds or credits");

    const support = api.ops(ACTOR.support);
    const [ticket] = await support.listTickets();
    const mine = await support.assignTicket(ticket!.id, ticket!.version);
    await support.resolveTicket(
      mine.id,
      { action: "CREDIT", amountMinor: 1000, note: "Broken" },
      mine.version
    );

    await user.click(screen.getByTestId("account-link"));
    await user.click(await screen.findByTestId("account-wallet"));
    expect(await screen.findByTestId("wallet-balance")).toHaveTextContent("$10.00");
    expect(screen.getByTestId("wallet-entry")).toHaveTextContent("Credit from support (simulated).");

    await user.click(screen.getByTestId("notify-link"));
    const items = await screen.findAllByTestId("notification");
    expect(items[0]).toHaveTextContent("Unread");
    await user.click(screen.getByTestId("notify-read-all"));
    await waitFor(() => expect(screen.queryByTestId("notify-read-all")).toBeNull());
    await user.click(screen.getAllByTestId("notification")[0]!);
    expect(await screen.findByTestId("ticket-resolution")).toHaveTextContent("A credit of $10.00");
  });

  it("CM-028..031: the organizer ticks a task, proposes a change and chats with the team", async () => {
    const api = createMockApi({ seed: 1, latencyMs: 0 });
    const draft = await api.draftEventFromPrompt("Rooftop birthday for 30 guests on Saturday", "en");
    await api.addEventDraftToCart(draft.id);
    await checkoutAll(api, "m-event");

    const user = setup(api);
    await user.click(await screen.findByRole("tab", { name: "Events" }));
    await user.click((await screen.findAllByTestId("my-event"))[0]!);
    expect(await screen.findByTestId("event-version")).toHaveTextContent("Version 1");

    const task = screen.getAllByTestId("event-task")[0]!;
    await user.click(task);
    await waitFor(() => expect(task).toHaveAttribute("aria-checked", "true"));

    await user.click(screen.getByTestId("rev-submit"));
    expect(await screen.findByTestId("rev-error")).toHaveTextContent("Change at least one detail first.");
    const guests = screen.getByTestId("rev-guests");
    await user.clear(guests);
    await user.type(guests, "40");
    await user.click(screen.getByTestId("rev-submit"));
    const rev = await screen.findByTestId("revision-REVIEWING");
    expect(rev).toHaveTextContent("Guests +10");

    await user.click(screen.getByTestId("chat-send"));
    expect(await screen.findAllByText("Required")).not.toHaveLength(0);
    await user.type(screen.getByTestId("chat-input"), "Can we start at 7?");
    await user.click(screen.getByTestId("chat-send"));
    expect(await screen.findByTestId("chat-ORGANIZER")).toHaveTextContent("Can we start at 7?");
    expect(screen.getByTestId("event-timeline")).toHaveTextContent("Change sent for review");
  });
});
