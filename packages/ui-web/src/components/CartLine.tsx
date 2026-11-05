import { useId } from "react";
import { Button } from "./Button";

export interface CartLineLabels {
  quantity: string;
  increase: string;
  decrease: string;
  remove: string;
  select: string;
}

export interface CartLineProps {
  title: string;
  providerLabel: string;
  kindLabel: string;
  quantity: number;
  /** Pre-formatted line total. */
  totalLabel: string;
  labels: CartLineLabels;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  onQuantityChange: (next: number) => void;
  onRemove: () => void;
  minQuantity?: number;
  maxQuantity?: number;
  testId?: string;
}

export function CartLine({
  title,
  providerLabel,
  kindLabel,
  quantity,
  totalLabel,
  labels,
  selected,
  onSelectedChange,
  onQuantityChange,
  onRemove,
  minQuantity = 1,
  maxQuantity = 99,
  testId,
}: CartLineProps) {
  const qtyId = useId();
  return (
    <li className="bp-cartline" data-testid={testId}>
      {onSelectedChange ? (
        <input
          type="checkbox"
          className="bp-cartline__select"
          checked={selected ?? false}
          onChange={(e) => onSelectedChange(e.target.checked)}
          aria-label={labels.select}
        />
      ) : null}
      <div className="bp-cartline__info">
        <p className="bp-cartline__title">{title}</p>
        <p className="bp-cartline__meta">
          {kindLabel} · {providerLabel}
        </p>
      </div>
      <div className="bp-cartline__qty" role="group" aria-labelledby={qtyId}>
        <span id={qtyId} className="bp-visually-hidden">
          {labels.quantity}
        </span>
        <Button
          variant="secondary"
          aria-label={labels.decrease}
          disabled={quantity <= minQuantity}
          onClick={() => onQuantityChange(quantity - 1)}
        >
          −
        </Button>
        <output className="bp-cartline__count" aria-live="polite">
          {quantity}
        </output>
        <Button
          variant="secondary"
          aria-label={labels.increase}
          disabled={quantity >= maxQuantity}
          onClick={() => onQuantityChange(quantity + 1)}
        >
          +
        </Button>
      </div>
      <span className="bp-cartline__total">{totalLabel}</span>
      <Button variant="tertiary" onClick={onRemove} aria-label={labels.remove}>
        ×
      </Button>
    </li>
  );
}
