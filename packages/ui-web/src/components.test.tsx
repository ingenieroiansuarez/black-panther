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
  Modal,
  PantherMark,
  ProductCard,
  StatusBadge,
  TextField,
} from "./index";
import { axeViolations } from "./test-utils";

describe("Button", () => {
  it("fires onClick", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is disabled and busy while loading", async () => {
    const onClick = vi.fn();
    render(
      <Button loading loadingLabel="Saving…" onClick={onClick}>
        Save
      </Button>
    );
    const btn = screen.getByRole("button", { name: "Saving…" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("defaults to type=button so it never submits forms by accident", () => {
    render(<Button>Ok</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });
});

describe("TextField", () => {
  it("links label, hint and error", async () => {
    const { container } = render(<TextField label="Email" hint="We never share it" error="Required" />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("We never share it Required");
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
    expect(await axeViolations(container)).toEqual([]);
  });

  it("is not marked invalid without an error", () => {
    render(<TextField label="Name" />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });
});

describe("StatusBadge", () => {
  it("always shows text, not only color", () => {
    render(<StatusBadge tone="success" label="Delivered" />);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
  });
});

describe("ProductCard", () => {
  it("calls the action with an accessible name", async () => {
    const onAction = vi.fn();
    const { container } = render(
      <ProductCard
        title="Rosé Magnum"
        providerLabel="by Harbor Cellars"
        priceLabel="$45.99"
        kindLabel="Product"
        actionLabel="Add to cart"
        actionAccessibleLabel="Add Rosé Magnum to cart"
        onAction={onAction}
      />
    );
    await userEvent.click(screen.getByRole("button", { name: "Add Rosé Magnum to cart" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: "Rosé Magnum" })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it("replaces the action with a status when unavailable", () => {
    render(
      <ProductCard
        title="X"
        providerLabel="p"
        priceLabel="$1"
        kindLabel="Product"
        actionLabel="Add"
        onAction={() => {}}
        unavailable
        unavailableLabel="Out of stock"
      />
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
  });
});

describe("CartLine", () => {
  const labels = {
    quantity: "Quantity",
    increase: "Increase quantity of Ice",
    decrease: "Decrease quantity of Ice",
    remove: "Remove Ice",
    select: "Include Ice in checkout",
  };

  function Harness({ onRemove = () => {} }: { onRemove?: () => void }) {
    const [qty, setQty] = useState(1);
    const [selected, setSelected] = useState(true);
    return (
      <ul>
        <CartLine
          title="Ice"
          providerLabel="by Cold Co"
          kindLabel="Product"
          quantity={qty}
          totalLabel={`$${qty * 5}.00`}
          labels={labels}
          selected={selected}
          onSelectedChange={setSelected}
          onQuantityChange={setQty}
          onRemove={onRemove}
          maxQuantity={3}
        />
      </ul>
    );
  }

  it("updates quantity within bounds", async () => {
    const { container } = render(<Harness />);
    const dec = screen.getByRole("button", { name: labels.decrease });
    const inc = screen.getByRole("button", { name: labels.increase });
    expect(dec).toBeDisabled();
    await userEvent.click(inc);
    await userEvent.click(inc);
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(inc).toBeDisabled();
    expect(screen.getByText("$15.00")).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it("toggles selection and removes", async () => {
    const onRemove = vi.fn();
    render(<Harness onRemove={onRemove} />);
    const box = screen.getByRole("checkbox", { name: labels.select });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: labels.remove }));
    expect(onRemove).toHaveBeenCalledOnce();
  });
});

describe("AIProposalCard", () => {
  const base = {
    title: "Panther AI suggestion",
    summary: "Rooftop party for 30",
    items: [{ id: "1", label: "Bartender", detail: "4 hours" }],
    assumptionsTitle: "Assumptions",
    assumptions: ["Saturday 8pm"],
    disclaimer: "Draft only",
    approveLabel: "Approve",
    rejectLabel: "Not now",
    approvedMessage: "Approved",
    rejectedMessage: "Dismissed",
  };

  it("requires an explicit decision and reports it", async () => {
    const onApprove = vi.fn();
    const { rerender, container } = render(
      <AIProposalCard {...base} state="pending" onApprove={onApprove} onReject={() => {}} />
    );
    expect(screen.getByText("Saturday 8pm")).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledOnce();
    rerender(<AIProposalCard {...base} state="approved" onApprove={onApprove} onReject={() => {}} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Approved");
  });
});

describe("Modal", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Modal open={open} title="Details" closeLabel="Close" onClose={() => setOpen(false)}>
          <button>Inside</button>
        </Modal>
      </>
    );
  }

  it("opens labelled, moves focus in, closes on Escape and restores focus", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    await userEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Details" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    expect(await axeViolations(dialog)).toEqual([]);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("traps Tab focus inside the dialog", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Inside" })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Inside" })).toHaveFocus();
  });
});

describe("LoadingSkeleton and EmptyState", () => {
  it("announces loading", () => {
    render(<LoadingSkeleton label="Loading…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
  });

  it("renders empty state with action", async () => {
    const { container } = render(
      <EmptyState title="Your cart is empty" body="Add something" action={<Button>Browse</Button>} />
    );
    expect(screen.getByRole("heading", { name: "Your cart is empty" })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe("PantherMark", () => {
  it("is an image with a label, or hidden when decorative", () => {
    const { rerender } = render(<PantherMark label="Panther placeholder" />);
    expect(screen.getByRole("img", { name: "Panther placeholder" })).toHaveAttribute(
      "data-placeholder",
      "true"
    );
    rerender(<PantherMark label="" />);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
