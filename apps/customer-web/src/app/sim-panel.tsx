"use client";

import { Button } from "@bp/ui-web";
import { useApp } from "@/lib/app-state";

/** Developer panel for the simulated backend (docs/10). Never shipped to production. */
export function SimPanel() {
  const { api, t, showToast, refreshCart, sharedUrl, account } = useApp();
  // Fault injection must not call the API afterwards, or the fault would be consumed here.
  const run = async (fn: () => Promise<unknown>) => {
    await fn();
    showToast(t("sim.done"));
  };
  return (
    <details className="sim-panel" data-testid="sim-panel">
      <summary>{t("sim.title")}</summary>
      <p className="sim-panel__mode" data-testid="sim-mode">
        {sharedUrl === undefined
          ? null
          : sharedUrl
            ? t(account ? "ops.sim.api" : "ops.sim.shared", { url: sharedUrl })
            : t("ops.sim.local")}
      </p>
      {/* In a shared world these belong to the Org Admin; the simulator refuses a customer. */}
      {sharedUrl !== null ? null : (
        <div className="sim-panel__actions">
          <Button
            variant="secondary"
            data-testid="sim-reset"
            onClick={() =>
              void run(async () => {
                await api.sim.reset();
                await refreshCart();
                window.location.assign("/");
              })
            }
          >
            {t("sim.reset")}
          </Button>
          <Button
            variant="secondary"
            data-testid="sim-timeout"
            onClick={() => void run(() => api.sim.injectFault("NEXT_REQUEST_TIMEOUT"))}
          >
            {t("sim.timeout")}
          </Button>
          <Button
            variant="secondary"
            data-testid="sim-stock-drop"
            onClick={() => void run(() => api.sim.injectFault("STOCK_DROP"))}
          >
            {t("sim.stockDrop")}
          </Button>
        </div>
      )}
    </details>
  );
}
