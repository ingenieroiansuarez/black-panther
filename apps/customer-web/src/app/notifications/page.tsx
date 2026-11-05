"use client";

import { Button, EmptyState, LoadingSkeleton } from "@bp/ui-web";
import type { MessageKey } from "@bp/i18n";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

/** SCR-CW-040: what changed on your orders, events and requests, built from the shared journal. */
export default function NotificationsPage() {
  const { api, t, dateTime, errorText, showToast, live } = useApp();
  const feed = useAsync(() => api.listNotifications(), [api, live]);
  const [busy, setBusy] = useState(false);

  const markAll = async () => {
    const top = feed.data?.items[0]?.sequence;
    if (!top) return;
    setBusy(true);
    try {
      feed.setData(await api.markNotificationsRead(top));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="panel__head">
        <h1>{t("notify.title")}</h1>
        {feed.data?.unread ? (
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => void markAll()}
            data-testid="notify-read-all"
          >
            {t("notify.markAll")}
          </Button>
        ) : null}
      </div>
      {feed.loading && !feed.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={4} />
      ) : feed.error || !feed.data ? (
        <ErrorState message={errorText(feed.error)} onRetry={feed.reload} />
      ) : !feed.data.items.length ? (
        <EmptyState title={t("notify.empty")} body={t("notify.emptyBody")} testId="notify-empty" />
      ) : (
        <ul className="card-list" data-testid="notify-list">
          {feed.data.items.map((n) => (
            <li key={n.id}>
              <Link
                href={n.href}
                className={`card-link${n.read ? "" : " card-link--unread"}`}
                data-testid="notification"
                data-read={n.read}
              >
                <span className="card-link__head">
                  <strong>{t(`notify.${n.type}` as MessageKey, n.params)}</strong>
                  {!n.read ? <span className="dot" aria-label={t("notify.unread")} /> : null}
                </span>
                <span className="muted">{dateTime(n.at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
