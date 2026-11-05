import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  AIProposalCard,
  Button,
  CartLine,
  EmptyState,
  LoadingSkeleton,
  ProductCard,
  StatusBadge,
  TextField,
} from "./index";

describe("mobile Button", () => {
  it("presses and exposes role + label", async () => {
    const onPress = vi.fn();
    render(<Button label="Order" onPress={onPress} />);
    await userEvent.click(screen.getByRole("button", { name: "Order" }));
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("ignores presses while loading", async () => {
    const onPress = vi.fn();
    render(<Button label="Pay" loading loadingLabel="Processing" onPress={onPress} />);
    const btn = screen.getByRole("button", { name: "Processing" });
    expect(btn).toHaveAttribute("aria-disabled", "true");
    expect(btn).toHaveAttribute("aria-busy", "true");
    // Disabled Pressables block pointer events; bypass the check to prove the handler is not called.
    await userEvent.setup({ pointerEventsCheck: 0 }).click(btn);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("mobile TextField", () => {
  it("shows error as alert", () => {
    render(<TextField label="Phone" error="Enter a valid number" />);
    expect(screen.getByLabelText("Phone")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid number");
  });
});

describe("mobile ProductCard and StatusBadge", () => {
  it("adds to cart", async () => {
    const onAction = vi.fn();
    render(
      <ProductCard
        title="Sparkling Rosé"
        providerLabel="by Harbor Cellars"
        priceLabel="$32.00"
        kindLabel="Product"
        actionLabel="Add"
        actionAccessibilityLabel="Add Sparkling Rosé to cart"
        onAction={onAction}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: "Add Sparkling Rosé to cart" }));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("badge has a text label", () => {
    render(<StatusBadge tone="warning" label="Out of stock" />);
    expect(screen.getByLabelText("Out of stock")).toBeInTheDocument();
  });
});

describe("mobile CartLine", () => {
  it("respects quantity bounds", async () => {
    function Harness() {
      const [q, setQ] = useState(1);
      return (
        <CartLine
          title="Ice"
          providerLabel="Cold Co"
          quantity={q}
          totalLabel={`$${q}`}
          labels={{ increase: "More ice", decrease: "Less ice", remove: "Remove ice", quantity: "Quantity" }}
          onQuantityChange={setQ}
          onRemove={() => {}}
          maxQuantity={2}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "More ice" }));
    expect(screen.getByText("$2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More ice" })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("mobile AIProposalCard, LoadingSkeleton, EmptyState", () => {
  it("approves explicitly", async () => {
    const onApprove = vi.fn();
    render(
      <AIProposalCard
        title="Suggestion"
        summary="Rooftop party"
        items={[{ id: "a", label: "DJ" }]}
        assumptionsTitle="Assumptions"
        assumptions={["30 guests"]}
        disclaimer="Draft only"
        approveLabel="Approve"
        rejectLabel="Not now"
        approvedMessage="Approved"
        rejectedMessage="Dismissed"
        state="pending"
        onApprove={onApprove}
        onReject={() => {}}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it("announces loading and renders empty state", () => {
    render(
      <>
        <LoadingSkeleton label="Loading…" />
        <EmptyState title="Nothing here" body="Try again later" />
      </>
    );
    expect(screen.getByLabelText("Loading…")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
  });
});
