"use client";

import { EmptyState, LoadingSkeleton, StatusBadge } from "@bp/ui-web";
import type { MessageKey } from "@bp/i18n";
import Link from "next/link";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-038: simulated credits and refunds. No real money is held or moved (docs/12). */
export default function WalletPage() {
  const { api, t, money, dateTime, errorText, live } = useApp();
  const w = useAsync(() => api.getWallet(), [api, live]);
  return (
    <div className="stack">
      <h1>{t("wallet.title")}</h1>
      <p className="notice">{t("wallet.simulated")}</p>
      {w.loading && !w.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={4} />
      ) : w.error || !w.data ? (
        <ErrorState message={errorText(w.error)} onRetry={w.reload} />
      ) : (
        <>
          <section className="panel" aria-labelledby="bal">
            <h2 id="bal">{t("wallet.balance")}</h2>
            <p className="wallet-balance" data-testid="wallet-balance">
              {money(w.data.balance.minorUnits)}
            </p>
            <p className="muted">{t("wallet.howToUse")}</p>
          </section>
          <section aria-labelledby="hist">
            <h2 id="hist">{t("wallet.history")}</h2>
            {!w.data.entries.length ? (
              <EmptyState title={t("wallet.empty")} body={t("wallet.emptyBody")} testId="wallet-empty" />
            ) : (
              <ul className="card-list" data-testid="wallet-entries">
                {w.data.entries.map((e) => (
                  <li key={e.id} className="panel" data-testid="wallet-entry" data-kind={e.kind}>
                    <div className="panel__head">
                      <strong>
                        {e.kind === "DEBIT" ? "−" : e.kind === "CREDIT" ? "+" : ""}
                        {money(e.amount.minorUnits)}
                      </strong>
                      <StatusBadge
                        tone={e.kind === "CREDIT" ? "success" : e.kind === "DEBIT" ? "neutral" : "info"}
                        label={t(`wallet.kind.${e.kind}`)}
                      />
                    </div>
                    <p>{t(e.reasonKey as MessageKey)}</p>
                    <p className="muted">
                      {dateTime(e.at)}
                      {e.source.type === "ORDER" ? (
                        <>
                          {" · "}
                          <Link href={`/orders/${e.source.id}`}>{t("wallet.viewOrder")}</Link>
                        </>
                      ) : e.source.type === "TICKET" ? (
                        <>
                          {" · "}
                          <Link href={`/support/${e.source.id}`}>{t("wallet.viewRequest")}</Link>
                        </>
                      ) : null}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
