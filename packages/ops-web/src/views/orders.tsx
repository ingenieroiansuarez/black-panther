"use client";

import type { Delivery, Order, OrderState } from "@bp/contracts";
import { PROVIDERS } from "@bp/api-client";
import { Button, StatusBadge, TextField, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";

const OPEN: readonly OrderState[] = [
  "CREATED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "FULFILLING",
  "CANCEL_REQUESTED",
];

export function orderTone(s: OrderState): StatusTone {
  if (s === "FULFILLED") return "success";
  if (s === "REJECTED" || s === "CANCELLED" || s === "FULFILLMENT_FAILED") return "danger";
  if (s === "CANCEL_REQUESTED" || s === "CANCEL_DENIED") return "warning";
  if (s === "CREATED") return "brand";
  return "info";
}

export const shortId = (id: string) => `#${id.slice(-6).toUpperCase()}`;
export const providerName = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? id;

/** Partner staff queue: accept or reject, prepare, hand over, and decide cancellation requests. */
export function PartnerOrdersView() {
  const { t } = useOps();
  const [filter, setFilter] = useState<"open" | "all">("open");
  const q = useOpsQuery(async (ops) => {
    const [orders, deliveries] = await Promise.all([ops.listOrders(), ops.listDeliveries()]);
    return { orders, deliveries };
  });
  return (
    <section aria-labelledby="orders-title" className="ops-view">
      <div className="ops-view__head">
        <h1 id="orders-title">{t("ops.orders.title")}</h1>
        <label className="ops-field ops-field--inline">
          <span>{t("ops.orders.filterLabel")}</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as "open" | "all")}
            data-testid="order-filter"
          >
            <option value="open">{t("ops.orders.filterOpen")}</option>
            <option value="all">{t("ops.orders.filterAll")}</option>
          </select>
        </label>
      </div>
      <QueryState
        query={q}
        isEmpty={(d) => d.orders.filter((o) => filter === "all" || OPEN.includes(o.state)).length === 0}
        emptyTitle={t("ops.orders.empty")}
        emptyBody={t("ops.orders.emptyBody")}
      >
        {(d) => (
          <ul className="ops-cards" data-testid="partner-orders">
            {d.orders
              .filter((o) => filter === "all" || OPEN.includes(o.state))
              .map((o) => (
                <PartnerOrderCard
                  key={o.id}
                  order={o}
                  delivery={d.deliveries.find((x) => x.orderId === o.id)}
                />
              ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

function PartnerOrderCard({ order: o, delivery }: { order: Order; delivery?: Delivery }) {
  const { t, ops, money, dateTime } = useOps();
  const { run, busy } = useCommand();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const key = (k: string) => `${o.id}:${k}`;

  const reject = async () => {
    if (!reason.trim()) return setReasonError(t("ops.reason.required"));
    if (await run(key("reject"), () => ops.rejectOrder(o.id, reason, o.version))) setRejecting(false);
  };

  return (
    <li className="ops-card" data-testid={`order-${o.id}`}>
      <div className="ops-card__head">
        <strong>{shortId(o.id)}</strong>
        <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />
      </div>
      <p className="ops-muted">{t("ops.orders.placed", { date: dateTime(o.createdAt) })}</p>
      <ul className="ops-lines">
        {o.lines.map((l) => (
          <li key={l.itemId}>
            {l.quantity} × {l.title}
          </li>
        ))}
      </ul>
      <p>
        {t("ops.col.total")}: {money(o.total.minorUnits)}
      </p>
      {delivery ? (
        <p data-testid="order-delivery">
          {t("ops.orders.delivery", { state: t(`delivery.${delivery.state}`) })}
        </p>
      ) : null}
      {o.state === "CANCEL_REQUESTED" ? <p className="ops-warning">{t("ops.orders.cancelPending")}</p> : null}

      <div className="ops-actions">
        {o.state === "CREATED" && !rejecting ? (
          <>
            <Button
              loading={busy === key("accept")}
              onClick={() => void run(key("accept"), () => ops.acceptOrder(o.id, o.version))}
              data-testid="order-accept"
            >
              {t("ops.orders.accept")}
            </Button>
            <Button variant="secondary" onClick={() => setRejecting(true)} data-testid="order-reject">
              {t("ops.orders.reject")}
            </Button>
          </>
        ) : null}
        {o.state === "ACCEPTED" ? (
          <Button
            loading={busy === key("prep")}
            onClick={() => void run(key("prep"), () => ops.startPreparing(o.id, o.version))}
            data-testid="order-prepare"
          >
            {t("ops.orders.prepare")}
          </Button>
        ) : null}
        {o.state === "PREPARING" ? (
          <Button
            loading={busy === key("ready")}
            onClick={() => void run(key("ready"), () => ops.markReady(o.id, o.version))}
            data-testid="order-ready"
          >
            {t("ops.orders.ready")}
          </Button>
        ) : null}
        {o.state === "CANCEL_REQUESTED" ? (
          <>
            <Button
              variant="destructive"
              loading={busy === key("approve")}
              onClick={() => void run(key("approve"), () => ops.decideCancellation(o.id, true, o.version))}
              data-testid="order-approve-cancel"
            >
              {t("ops.orders.approveCancel")}
            </Button>
            <Button
              variant="secondary"
              loading={busy === key("deny")}
              onClick={() => void run(key("deny"), () => ops.decideCancellation(o.id, false, o.version))}
              data-testid="order-deny-cancel"
            >
              {t("ops.orders.denyCancel")}
            </Button>
          </>
        ) : null}
        {o.state === "READY" || o.state === "FULFILLING" ? (
          <p className="ops-muted">{t("ops.orders.waiting")}</p>
        ) : null}
      </div>

      {rejecting && o.state === "CREATED" ? (
        <form
          className="ops-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void reject();
          }}
        >
          <TextField
            label={t("ops.orders.rejectReason")}
            value={reason}
            maxLength={280}
            error={reasonError}
            onChange={(e) => {
              setReason(e.target.value);
              setReasonError(undefined);
            }}
            data-testid="order-reject-reason"
          />
          <div className="ops-actions">
            <Button
              type="submit"
              variant="destructive"
              loading={busy === key("reject")}
              data-testid="order-reject-confirm"
            >
              {t("ops.orders.confirmReject")}
            </Button>
            <Button type="button" variant="tertiary" onClick={() => setRejecting(false)}>
              {t("ops.cancel")}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** Read-only board of every order (Control Center). */
export function OrdersBoardView() {
  const { t, money } = useOps();
  const q = useOpsQuery((ops) => ops.listOrders());
  return (
    <section aria-labelledby="board-title" className="ops-view">
      <h1 id="board-title">{t("ops.orders.board")}</h1>
      <QueryState
        query={q}
        isEmpty={(d) => d.length === 0}
        emptyTitle={t("ops.orders.empty")}
        emptyBody={t("ops.orders.emptyBody")}
      >
        {(orders) => (
          <div className="ops-table-wrap" tabIndex={0} role="region" aria-labelledby="board-title">
            <table className="ops-table" data-testid="orders-board">
              <thead>
                <tr>
                  <th scope="col">{t("ops.col.order")}</th>
                  <th scope="col">{t("ops.col.provider")}</th>
                  <th scope="col">{t("ops.col.state")}</th>
                  <th scope="col">{t("ops.col.items")}</th>
                  <th scope="col">{t("ops.col.total")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>{shortId(o.id)}</td>
                    <td>{providerName(o.providerId)}</td>
                    <td>
                      <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />
                    </td>
                    <td>{o.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")}</td>
                    <td>{money(o.total.minorUnits)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}
