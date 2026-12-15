import type { ReactNode } from "react";
import { Button } from "./Button";
import { ProductArt, type ProductArtKind } from "./ProductArt";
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
  /** Without an image, draw generated neon art for this kind and seed. */
  art?: { kind: ProductArtKind; seed: string };
  /** Extra content at the bottom of the card, e.g. a details link. */
  extra?: ReactNode;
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
  art,
  extra,
  testId,
}: ProductCardProps) {
  return (
    <article className="bp-card bp-product" data-testid={testId}>
      <div className="bp-product__media">
        {media ??
          (imageUrl ? (
            <img src={imageUrl} alt={imageAlt} />
          ) : art ? (
            <ProductArt kind={art.kind} seed={art.seed} />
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
        {extra ? <div className="bp-product__extra">{extra}</div> : null}
      </div>
    </article>
  );
}
