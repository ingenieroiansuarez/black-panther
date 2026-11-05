"use client";

import type { OrderTracking } from "@bp/contracts";
import { useApp } from "@/lib/app-state";

const STOPS = ["pickup", "onTheWay", "dropoff"] as const;

/**
 * SCR-CW-024 live delivery view. The prototype has no map provider or real positions (ADR-021):
 * progress is a schematic route driven by the shared delivery state, updated live.
 */
export function TrackingPanel({ tracking: tr }: { tracking: OrderTracking | undefined }) {
  const { t, dateTime } = useApp();
  if (!tr?.deliveryState) return null;
  const pct = Math.round(tr.progress * 100);
  return (
    <section className="panel" aria-labelledby="trk-title" data-testid="tracking">
      <h2 id="trk-title">{t("tracking.title")}</h2>
      <p data-testid="tracking-state">{t(`delivery.${tr.deliveryState}`)}</p>
      <div
        className="route"
        role="progressbar"
        aria-label={t("tracking.progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={t(`delivery.${tr.deliveryState}`)}
      >
        <div className="route__fill" style={{ width: `${pct}%` }} />
        <span className="route__car" style={{ left: `${pct}%` }} aria-hidden="true">
          ●
        </span>
      </div>
      <ol className="route__stops" aria-hidden="true">
        {STOPS.map((s) => (
          <li key={s}>{t(`tracking.${s}`)}</li>
        ))}
      </ol>
      <p className="muted">
        {tr.driverName ? t("tracking.driver", { name: tr.driverName }) : t("tracking.noDriver")} ·{" "}
        {t("tracking.updated", { time: dateTime(tr.updatedAt) })}
      </p>
      <p className="notice">{t("tracking.schematic")}</p>
    </section>
  );
}
