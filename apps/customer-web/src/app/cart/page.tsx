"use client";

import { cartTotal, groupByProvider, lineTotal, updateLine } from "@bp/domain";
import { Button, CartLine, EmptyState, LoadingSkeleton, PantherMark } from "@bp/ui-web";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { newIdempotencyKey } from "@/lib/api";
import { useApp } from "@/lib/app-state";
import { ErrorState, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

export default function CartPage() {
  const { api, t, money, cart, setCart, refreshCart, cartFailed, errorText, showToast } = useApp();
  const router = useRouter();
  const providerName = useProviders();
  const { data: catalog } = useAsync(() => api.listCatalog(), [api]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per checkout intent; reused if the user retries after a failure (idempotent).
  const checkoutKey = useRef<string | null>(null);

  if (!cart)
    return cartFailed ? (
      <ErrorState message={t("cart.loadError")} onRetry={() => void refreshCart()} />
    ) : (
      <LoadingSkeleton label={t("common.loading")} lines={4} />
    );

  if (cart.lines.length === 0) {
    return (
      <EmptyState
        testId="cart-empty"
        illustration={<PantherMark label="" size={72} />}
        title={t("cart.empty.title")}
        body={t("cart.empty.body")}
        action={<Link href="/delivery">{t("cart.empty.action")}</Link>}
      />
    );
  }

  const title = (itemId: string) => catalog?.find((c) => c.id === itemId)?.title ?? "…";
  const selected = cart.lines.filter((l) => l.selected);
  /** Applies the change locally first (optimistic), then reconciles with the API or reverts. */
  const mutate = async (
    optimistic: NonNullable<typeof cart> | null,
    fn: () => Promise<NonNullable<typeof cart>>
  ) => {
    checkoutKey.current = null;
    if (optimistic) setCart(optimistic);
    try {
      setCart(await fn());
    } catch (e) {
      showToast(errorText(e));
      await refreshCart();
    }
  };
  const patched = (lineId: string, patch: { quantity?: number; selected?: boolean }) => {
    try {
      return updateLine(cart, lineId, patch);
    } catch {
      return null;
    }
  };

  const checkout = async () => {
    setPending(true);
    setError(null);
    checkoutKey.current ??= newIdempotencyKey("checkout");
    try {
      const cs = await api.createCheckout(
        {
          cartId: cart.id,
          selectedLineIds: selected.map((l) => l.id),
          mode: selected.length === cart.lines.length ? "COMBINED" : "PARTIAL",
        },
        checkoutKey.current
      );
      router.push(`/checkout/${cs.id}`);
    } catch (e) {
      setError(errorText(e));
      setPending(false);
    }
  };

  return (
    <>
      <h1>{t("cart.title")}</h1>
      <p className="notice">{t("cart.selectHint")}</p>
      {[...groupByProvider(cart.lines).entries()].map(([providerId, lines]) => (
        <section key={providerId} className="cart-group" aria-labelledby={`grp-${providerId}`}>
          <h2 id={`grp-${providerId}`}>{providerName(providerId)}</h2>
          <ul className="cart-lines">
            {lines.map((line) => {
              const name = title(line.itemId);
              return (
                <CartLine
                  key={line.id}
                  testId={`cart-line-${line.itemId}`}
                  title={name}
                  providerLabel={providerName(line.providerId)}
                  kindLabel={t(`catalog.kind.${line.kind}`)}
                  quantity={line.quantity}
                  totalLabel={money(lineTotal(line).minorUnits)}
                  labels={{
                    quantity: t(line.kind === "SERVICE" ? "cart.hours" : "cart.quantity"),
                    increase: t("cart.increase", { title: name }),
                    decrease: t("cart.decrease", { title: name }),
                    remove: t("cart.remove", { title: name }),
                    select: t("cart.select", { title: name }),
                  }}
                  selected={line.selected}
                  onSelectedChange={(sel) =>
                    void mutate(patched(line.id, { selected: sel }), () =>
                      api.updateCartLine(line.id, { selected: sel })
                    )
                  }
                  onQuantityChange={(quantity) =>
                    void mutate(patched(line.id, { quantity }), () =>
                      api.updateCartLine(line.id, { quantity })
                    )
                  }
                  onRemove={() => void mutate(null, () => api.removeCartLine(line.id))}
                />
              );
            })}
          </ul>
        </section>
      ))}
      {error ? (
        <p role="alert" className="form-error" data-testid="cart-error">
          {error}
        </p>
      ) : null}
      <div className="cart-summary">
        <span>
          {t("cart.subtotal")}:{" "}
          <strong data-testid="cart-subtotal">{money(cartTotal(selected).minorUnits)}</strong>
        </span>
        <Button
          size="lg"
          disabled={selected.length === 0}
          loading={pending}
          loadingLabel={t("common.loading")}
          onClick={() => void checkout()}
          data-testid="checkout"
        >
          {t("cart.checkoutSelected", { count: selected.length })}
        </Button>
      </div>
    </>
  );
}
