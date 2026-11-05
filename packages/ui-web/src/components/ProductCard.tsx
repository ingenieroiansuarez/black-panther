import type { ReactNode } from "react";
import { Button } from "./Button";
import { StatusBadge } from "./StatusBadge";

export interface ProductCardProps {
  title: string;
  /** Pre-translated provider line, e.g. "by Harbor Cellars". */
  providerLabel: string;
  /** Pre-formatted price, e.g. "$45.99" or "From $120". */
  priceLabel: string;
  kindLabel: string;
  imageUrl?: string;
  imageAlt?: string;
  /** Visible button text, e.g. "Add to cart". */
  actionLabel: string;
  /** Accessible name for the action, e.g. "Add Rosé Magnum to cart". */
  actionAccessibleLabel?: string;
  onAction: () => void;
  unavailableLabel?: string;
  unavailable?: boolean;
  media?: ReactNode;
  testId?: string;
}

export function ProductCard({
  title,
  providerLabel,
  priceLabel,
  kindLabel,
  imageUrl,
  imageAlt = "",
  actionLabel,
  actionAccessibleLabel,
  onAction,
  unavailable,
  unavailableLabel,
  media,
  testId,
}: ProductCardProps) {
  return (
    <article className="bp-card bp-product" data-testid={testId}>
      <div className="bp-product__media">
        {media ??
          (imageUrl ? (
            <img src={imageUrl} alt={imageAlt} />
          ) : (
            <div className="bp-product__placeholder" aria-hidden="true" />
          ))}
        <StatusBadge tone="brand" label={kindLabel} className="bp-product__kind" />
      </div>
      <div className="bp-product__body">
        <h3 className="bp-product__title">{title}</h3>
        <p className="bp-product__provider">{providerLabel}</p>
        <div className="bp-product__footer">
          <span className="bp-product__price">{priceLabel}</span>
          {unavailable && unavailableLabel ? (
            <StatusBadge tone="warning" label={unavailableLabel} />
          ) : (
            <Button size="md" onClick={onAction} aria-label={actionAccessibleLabel}>
              {actionLabel}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
