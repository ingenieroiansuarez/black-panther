"use client";

import type { OrderTracking } from "@bp/contracts";
import { useApp } from "@/lib/app-state";

const STOPS = ["pickup", "onTheWay", "dropoff"] as const;
/** Schematic route in a 340×120 box: two cubic segments; the car is placed on it by `pointOnRoute`. */
const ROUTE = "M12 96 C 80 100, 90 40, 170 60 S 260 100, 328 36";
const SEGMENTS = [
  [
    [12, 96],
    [80, 100],
    [90, 40],
    [170, 60],
  ],
  [
    [170, 60],
    [250, 80],
    [260, 100],
    [328, 36],
  ],
] as const;

function pointOnRoute(progress: number): { x: number; y: number } {
  const p = Math.min(1, Math.max(0, progress));
  const seg = SEGMENTS[p < 0.5 ? 0 : 1];
  const t = p < 0.5 ? p * 2 : (p - 0.5) * 2;
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: seg.reduce((acc, pt, i) => acc + pt[0] * (w[i] ?? 0), 0),
    y: seg.reduce((acc, pt, i) => acc + pt[1] * (w[i] ?? 0), 0),
  };
}

/**
 * SCR-CW-024 live delivery view. The prototype has no map provider or real positions (ADR-021):
 * progress is a schematic route driven by the shared delivery state, updated live.
 */
export function TrackingPanel({ tracking: tr }: { tracking: OrderTracking | undefined }) {
  const { t, dateTime } = useApp();
  if (!tr?.deliveryState) return null;
  const pct = Math.round(tr.progress * 100);
  const car = pointOnRoute(tr.progress);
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
        {/* Neon route: a schematic curve, the lit part grows with progress. */}
        <svg className="route__svg" viewBox="0 0 340 120" aria-hidden="true">
          <path className="route__base" d={ROUTE} pathLength={100} />
          <path className="route__glow" d={ROUTE} pathLength={100} strokeDasharray={`${pct} 100`} />
          <path className="route__neon" d={ROUTE} pathLength={100} strokeDasharray={`${pct} 100`} />
          <circle className="route__end" cx="12" cy="96" r="6" />
          <circle className="route__end route__end--home" cx="328" cy="36" r="8" />
          <g className="route__car" style={{ transform: `translate(${car.x}px, ${car.y}px)` }}>
            <circle r="16" className="route__car-halo" />
            <circle r="8" className="route__car-dot" />
          </g>
        </svg>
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
