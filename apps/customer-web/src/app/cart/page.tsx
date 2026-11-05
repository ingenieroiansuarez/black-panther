"use client";

import { Button, CartLine, EmptyState, Modal, PantherMark } from "@bp/ui-web";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { groupByProvider, lineTotalMinor, subtotalMinor } from "@/lib/cart";
import { findItem, providers } from "@/lib/fixtures";

export default function CartPage() {
  const { t, money, cart, dispatch } = useApp();
  const [noticeOpen, setNoticeOpen] = useState(false);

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

  const groups = [...groupByProvider(cart).entries()];
  const selectedCount = cart.lines.filter((l) => l.selected).length;

  return (
    <>
      <h1>{t("cart.title")}</h1>
      {groups.map(([providerId, lines]) => (
        <section key={providerId} className="cart-group" aria-labelledby={`grp-${providerId}`}>
          <h2 id={`grp-${providerId}`}>{providers[providerId]?.name}</h2>
          <ul className="cart-lines">
            {lines.map((line) => {
              const title = findItem(line.itemId)?.title ?? line.itemId;
              return (
                <CartLine
                  key={line.id}
                  testId={`cart-line-${line.itemId}`}
                  title={title}
                  providerLabel={providers[line.providerId]?.name ?? ""}
                  kindLabel={t(`catalog.kind.${line.kind}`)}
                  quantity={line.quantity}
                  totalLabel={money(lineTotalMinor(line))}
                  labels={{
                    quantity: t("cart.quantity"),
                    increase: t("cart.increase", { title }),
                    decrease: t("cart.decrease", { title }),
                    remove: t("cart.remove", { title }),
                    select: t("cart.select", { title }),
                  }}
                  selected={line.selected}
                  onSelectedChange={(selected) => dispatch({ type: "select", lineId: line.id, selected })}
                  onQuantityChange={(quantity) =>
                    dispatch({ type: "setQuantity", lineId: line.id, quantity })
                  }
                  onRemove={() => dispatch({ type: "remove", lineId: line.id })}
                />
              );
            })}
          </ul>
        </section>
      ))}
      <div className="cart-summary">
        <span>
          {t("cart.subtotal")}:{" "}
          <strong data-testid="cart-subtotal">{money(subtotalMinor(cart, true))}</strong>
        </span>
        <Button
          size="lg"
          disabled={selectedCount === 0}
          onClick={() => setNoticeOpen(true)}
          data-testid="checkout"
        >
          {t("cart.checkout")}
        </Button>
      </div>
      <Modal
        open={noticeOpen}
        title={t("cart.checkoutTitle")}
        closeLabel={t("modal.close")}
        onClose={() => setNoticeOpen(false)}
      >
        <p>{t("cart.checkoutNotice")}</p>
      </Modal>
    </>
  );
}
