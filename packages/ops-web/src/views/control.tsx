"use client";

import { ACTORS } from "@bp/api-client";
import { StatusBadge } from "@bp/ui-web";
import { useOps, useOpsQuery } from "../provider";
import { QueryState, useOpsLink } from "../shell";
import { deliveryTone } from "./dispatch";
import { orderTone, shortId } from "./orders";

const actorName = (id: string) => ACTORS.find((a) => a.id === id)?.name ?? id;

/** Control Center overview: queue counts and anything that needs a human. */
export function OverviewView() {
  const { t } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(async (ops) => {
    const [orders, deliveries, bookings] = await Promise.all([
      ops.listOrders(),
      ops.listDeliveries(),
      ops.listBookings(),
    ]);
    return { orders, deliveries, bookings };
  });
  return (
    <section aria-labelledby="ov-title" className="ops-view">
      <h1 id="ov-title">{t("ops.overview.title")}</h1>
      <QueryState query={q} emptyTitle="">
        {({ orders, deliveries, bookings }) => {
          const open = orders.filter(
            (o) => !["FULFILLED", "REJECTED", "CANCELLED", "FULFILLMENT_FAILED"].includes(o.state)
          ).length;
          const unassigned = deliveries.filter((d) => d.state === "UNASSIGNED").length;
          const onRoad = deliveries.filter((d) =>
            ["ASSIGNED", "AT_PICKUP", "PICKED_UP", "IN_TRANSIT", "AT_DROPOFF"].includes(d.state)
          ).length;
          const pending = bookings.filter((b) => b.state === "PENDING_ACCEPTANCE").length;
          const exDeliveries = deliveries.filter((d) => ["DELIVERY_FAILED", "RETURNING"].includes(d.state));
          const exOrders = orders.filter((o) => o.state === "CANCEL_REQUESTED");
          const exBookings = bookings.filter((b) => b.state === "EXPIRED");
          const stats: [string, number, string][] = [
            [t("ops.overview.openOrders"), open, "stat-open"],
            [t("ops.overview.unassigned"), unassigned, "stat-unassigned"],
            [t("ops.overview.onRoad"), onRoad, "stat-onroad"],
            [t("ops.overview.pendingBookings"), pending, "stat-pending"],
          ];
          const none = exDeliveries.length + exOrders.length + exBookings.length === 0;
          return (
            <>
              <dl className="ops-stats">
                {stats.map(([label, n, id]) => (
                  <div key={id} className="ops-stat">
                    <dt>{label}</dt>
                    <dd data-testid={id}>{n}</dd>
                  </div>
                ))}
              </dl>
              <div className="ops-group" data-testid="exceptions">
                <h2>{t("ops.overview.exceptions")}</h2>
                {none ? (
                  <p className="ops-muted">{t("ops.overview.noExceptions")}</p>
                ) : (
                  <ul className="ops-list">
                    {exDeliveries.map((d) => (
                      <li key={d.id}>
                        <L href={`/orders/${d.orderId}`}>
                          {t("ops.col.order")} {shortId(d.orderId)}
                        </L>{" "}
                        <StatusBadge tone={deliveryTone(d.state)} label={t(`delivery.${d.state}`)} />{" "}
                        {d.failureReason ?? ""}
                      </li>
                    ))}
                    {exOrders.map((o) => (
                      <li key={o.id}>
                        <L href={`/orders/${o.id}`}>
                          {t("ops.col.order")} {shortId(o.id)}
                        </L>{" "}
                        <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} />
                      </li>
                    ))}
                    {exBookings.map((b) => (
                      <li key={b.id}>
                        {b.title} <StatusBadge tone="danger" label={t(`booking.${b.state}`)} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

/** Append-only event journal (docs/05 event shape), newest first. */
export function JournalView() {
  const { t, dateTime } = useOps();
  const q = useOpsQuery((ops) => ops.listAudit(200));
  return (
    <section aria-labelledby="jr-title" className="ops-view">
      <h1 id="jr-title">{t("ops.journal.title")}</h1>
      <QueryState
        query={q}
        isEmpty={(d) => d.length === 0}
        emptyTitle={t("ops.journal.empty")}
        emptyBody={t("ops.orders.emptyBody")}
      >
        {(events) => (
          <div className="ops-table-wrap" tabIndex={0} role="region" aria-labelledby="jr-title">
            <table className="ops-table" data-testid="journal">
              <thead>
                <tr>
                  <th scope="col">{t("ops.journal.seq")}</th>
                  <th scope="col">{t("ops.journal.event")}</th>
                  <th scope="col">{t("ops.journal.record")}</th>
                  <th scope="col">{t("ops.journal.actor")}</th>
                  <th scope="col">{t("ops.journal.time")}</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.eventId}>
                    <td>{e.sequence}</td>
                    <td>
                      <code>{e.eventType}</code>
                    </td>
                    <td>
                      {t(`ops.journal.type.${e.aggregateType}`)} {shortId(e.aggregateId)} · v
                      {e.aggregateVersion}
                    </td>
                    <td>{actorName(e.actorId)}</td>
                    <td>{dateTime(e.occurredAt)}</td>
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
