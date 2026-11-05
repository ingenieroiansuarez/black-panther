"use client";

import { Button, LoadingSkeleton } from "@bp/ui-web";
import type { MessageKey } from "@bp/i18n";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApp } from "@/lib/app-state";
import { ErrorState, useProviders } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

/**
 * SCR-CW-030: event documents generated from the current version (quote summary and run sheet).
 * Uploads are out of scope for the prototype: no personal documents are collected (docs/12).
 */
export default function EventDocumentsPage() {
  const { id } = useParams<{ id: string }>();
  const { api, t, money, dateTime, errorText } = useApp();
  const providerName = useProviders();
  const event = useAsync(() => api.getEvent(id), [api, id]);
  const catalog = useAsync(() => api.listCatalog(), [api]);

  const e = event.data;
  if (event.loading && !e) return <LoadingSkeleton label={t("common.loading")} lines={6} />;
  if (event.error || !e) return <ErrorState message={errorText(event.error)} onRetry={event.reload} />;
  const item = (rid: string) => catalog.data?.find((c) => c.id === rid);

  return (
    <article className="stack doc" data-testid="event-documents">
      <p className="no-print">
        <Link href={`/events/${e.id}`}>{t("event.workspace")}</Link>
      </p>
      <div className="panel__head">
        <h1>{t("event.documents")}</h1>
        <Button
          variant="secondary"
          className="no-print"
          onClick={() => window.print()}
          data-testid="doc-print"
        >
          {t("event.print")}
        </Button>
      </div>
      <p className="notice">{t("event.docsNotice", { version: e.version })}</p>

      <section className="panel" aria-labelledby="doc-quote" data-testid="doc-quote">
        <h2 id="doc-quote">{t("event.doc.quote")}</h2>
        <p>
          {e.details.title} · {dateTime(e.details.dateTime)} · {e.details.venue}
        </p>
        <table className="doc-table">
          <thead>
            <tr>
              <th scope="col">{t("event.doc.item")}</th>
              <th scope="col">{t("event.doc.provider")}</th>
              <th scope="col">{t("event.doc.qty")}</th>
              <th scope="col">{t("event.doc.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {e.details.items.map((i) => {
              const c = item(i.referenceId);
              return (
                <tr key={i.referenceId}>
                  <td>{c?.title ?? "…"}</td>
                  <td>{c ? providerName(c.providerId) : ""}</td>
                  <td>{i.quantity}</td>
                  <td>{c ? money(c.price.minorUnits * i.quantity) : ""}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                {t("checkout.summary.total")}
              </th>
              <td data-testid="doc-total">{money(e.quoteTotal.minorUnits)}</td>
            </tr>
          </tfoot>
        </table>
      </section>

      <section className="panel" aria-labelledby="doc-run" data-testid="doc-runsheet">
        <h2 id="doc-run">{t("event.doc.runSheet")}</h2>
        <dl className="facts">
          <div>
            <dt>{t("event.when")}</dt>
            <dd>{dateTime(e.details.dateTime)}</dd>
          </div>
          <div>
            <dt>{t("event.duration")}</dt>
            <dd>{t("event.durationHours", { hours: e.details.durationHours })}</dd>
          </div>
          <div>
            <dt>{t("event.guests")}</dt>
            <dd>{e.details.guestCount}</dd>
          </div>
          <div>
            <dt>{t("event.venue")}</dt>
            <dd>{e.details.venue}</dd>
          </div>
        </dl>
        <h3>{t("event.tasks")}</h3>
        <ul>
          {e.tasks.map((task) => (
            <li key={task.id}>
              {task.done ? "✓ " : "○ "}
              {t(task.key as MessageKey)}
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
