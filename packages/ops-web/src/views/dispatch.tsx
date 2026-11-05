"use client";

import { ACTORS, type DriverStatus } from "@bp/api-client";
import type { Delivery, DeliveryState } from "@bp/contracts";
import { can } from "@bp/domain";
import { Button, StatusBadge, type StatusTone } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";
import { providerName, shortId } from "./orders";

export function deliveryTone(s: DeliveryState): StatusTone {
  if (s === "DELIVERED") return "success";
  if (s === "DELIVERY_FAILED" || s === "RETURNING" || s === "RETURNED") return "danger";
  if (s === "UNASSIGNED") return "warning";
  return "info";
}

const actorName = (id: string) => ACTORS.find((a) => a.id === id)?.name ?? id;
/** Reassignment is only allowed before pickup (docs/05). */
const ASSIGNABLE: readonly DeliveryState[] = ["UNASSIGNED", "ASSIGNED"];

/**
 * Dispatch board: offers and reassignments with the full assignment history. Support agents see
 * it read-only; the adapter enforces the same rule, so hiding the control is only a courtesy.
 */
export function DispatchView() {
  const { t, actor } = useOps();
  const canAssign = can(actor, "delivery.assign");
  const q = useOpsQuery(async (ops) => {
    const [deliveries, drivers] = await Promise.all([
      ops.listDeliveries(),
      canAssign ? ops.listDrivers() : Promise.resolve([]),
    ]);
    return { deliveries, drivers };
  });
  return (
    <section aria-labelledby="dsp-title" className="ops-view">
      <h1 id="dsp-title">{t("ops.dispatch.title")}</h1>
      <QueryState query={q} emptyTitle={t("ops.dispatch.empty")}>
        {(d) => (
          <div className="ops-split">
            <div>
              {d.deliveries.length === 0 ? (
                <p className="ops-muted" data-testid="view-empty">
                  {t("ops.dispatch.empty")}
                </p>
              ) : (
                <ul className="ops-cards" data-testid="dispatch">
                  {d.deliveries.map((x) => (
                    <DeliveryCard key={x.id} delivery={x} drivers={d.drivers} canAssign={canAssign} />
                  ))}
                </ul>
              )}
            </div>
            {canAssign ? (
              <div className="ops-group" data-testid="drivers">
                <h2>{t("ops.dispatch.drivers")}</h2>
                <ul className="ops-list">
                  {d.drivers.map((s) => (
                    <li key={s.actor.id}>
                      <span>{s.actor.name}</span>{" "}
                      <StatusBadge
                        tone={s.activeDeliveryId ? "info" : s.online ? "success" : "neutral"}
                        label={
                          s.activeDeliveryId
                            ? t("ops.dispatch.busy")
                            : s.online
                              ? t("ops.dispatch.online")
                              : t("ops.dispatch.offline")
                        }
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </QueryState>
    </section>
  );
}

function DeliveryCard({
  delivery: d,
  drivers,
  canAssign,
}: {
  delivery: Delivery;
  drivers: DriverStatus[];
  canAssign: boolean;
}) {
  const { t, ops } = useOps();
  const { run, busy } = useCommand();
  const last = d.assignments.at(-1);
  const current = last && (last.status === "OFFERED" || last.status === "ACCEPTED") ? last : undefined;
  const choices = drivers.filter((s) => s.online && s.actor.id !== current?.driverId);
  const [driverId, setDriverId] = useState("");
  const selected = choices.some((c) => c.actor.id === driverId) ? driverId : (choices[0]?.actor.id ?? "");
  const selectId = `drv-${d.id}`;

  return (
    <li className="ops-card" data-testid={`delivery-${d.id}`}>
      <div className="ops-card__head">
        <strong>
          {t("ops.col.order")} {shortId(d.orderId)}
        </strong>
        <StatusBadge tone={deliveryTone(d.state)} label={t(`delivery.${d.state}`)} />
      </div>
      <p className="ops-muted">{providerName(d.providerId)}</p>
      {current ? (
        <p data-testid="dsp-current">
          {current.status === "OFFERED"
            ? t("ops.dispatch.offered", { driver: actorName(current.driverId) })
            : t("ops.dispatch.assigned", { driver: actorName(current.driverId) })}
        </p>
      ) : null}
      {d.failureReason ? <p className="ops-warning">{d.failureReason}</p> : null}

      {canAssign && ASSIGNABLE.includes(d.state) ? (
        choices.length === 0 ? (
          <p className="ops-muted">{t("ops.dispatch.chooseDriver")}</p>
        ) : (
          <div className="ops-inline-form ops-inline-form--row">
            <label className="ops-field" htmlFor={selectId}>
              <span>{t("ops.dispatch.offerTo", { order: shortId(d.orderId) })}</span>
              <select
                id={selectId}
                value={selected}
                onChange={(e) => setDriverId(e.target.value)}
                data-testid="dsp-driver"
              >
                {choices.map((c) => (
                  <option key={c.actor.id} value={c.actor.id}>
                    {c.actor.name}
                  </option>
                ))}
              </select>
            </label>
            <Button
              loading={busy === d.id}
              onClick={() => void run(d.id, () => ops.offerDelivery(d.id, selected, d.version))}
              data-testid="dsp-offer"
            >
              {current ? t("ops.dispatch.reassign") : t("ops.dispatch.offer")}
            </Button>
          </div>
        )
      ) : null}

      {d.assignments.length ? (
        <details className="ops-history">
          <summary>{t("ops.dispatch.history")}</summary>
          <ol data-testid="dsp-history">
            {d.assignments.map((a) => (
              <li key={a.id}>
                {t("ops.dispatch.revision", {
                  revision: a.revision,
                  driver: actorName(a.driverId),
                  status: t(`assign.${a.status}`),
                })}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </li>
  );
}
