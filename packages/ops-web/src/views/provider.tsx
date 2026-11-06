"use client";

import type { CatalogListing, EventRecord, EventRevision, ItemKind, Order } from "@bp/contracts";
import { can, ROLE_ACTIONS } from "@bp/domain";
import { PROVIDERS } from "@bp/api-client";
import type { MessageKey } from "@bp/i18n";
import { Button, StatusBadge, TextField } from "@bp/ui-web";
import { useState } from "react";
import { useOps, useOpsQuery } from "../provider";
import { QueryState, useOpsLink } from "../shell";
import { eventTone, Forbidden, RevisionImpactList, revisionTone } from "./events";
import { inStage, orderTone, providerName, shortId } from "./orders";

const LOW_STOCK = 3;

/** Number tile that links to the list behind it. */
function Tile({
  label,
  value,
  href,
  testId,
}: {
  label: string;
  value: number;
  href: string;
  testId: string;
}) {
  const L = useOpsLink();
  return (
    <li className="ops-tile" data-testid={testId}>
      <L href={href}>
        <span className="ops-tile__value">{value}</span>
        <span className="ops-tile__label">{label}</span>
      </L>
    </li>
  );
}

/** SCR-PA-001: what needs a partner's attention now. The live order queue sits below it. */
export function PartnerDashboard() {
  const { t } = useOps();
  const q = useOpsQuery(async (ops) => {
    const [orders, subs, stock, feed] = await Promise.all([
      ops.listOrders(),
      ops.listSubstitutions(),
      ops.listInventory(),
      ops.listNotifications(),
    ]);
    return { orders, subs, stock, feed };
  });
  return (
    <section aria-labelledby="dash-title" className="ops-view">
      <h2 id="dash-title" className="bp-visually-hidden">
        {t("ops.dash.title")}
      </h2>
      <QueryState query={q} emptyTitle="">
        {(d) => {
          const count = (stage: Parameters<typeof inStage>[0]) =>
            d.orders.filter((o) => inStage(stage, o, d.subs)).length;
          return (
            <ul className="ops-tiles" aria-label={t("ops.dash.title")} data-testid="dashboard">
              <Tile
                label={t("ops.dash.incoming")}
                value={count("incoming")}
                href="/?stage=incoming"
                testId="tile-incoming"
              />
              <Tile
                label={t("ops.dash.preparing")}
                value={count("preparing")}
                href="/?stage=preparing"
                testId="tile-preparing"
              />
              <Tile
                label={t("ops.dash.waiting")}
                value={count("exceptions")}
                href="/?stage=exceptions"
                testId="tile-exceptions"
              />
              <Tile
                label={t("ops.dash.lowStock", { n: LOW_STOCK })}
                value={d.stock.filter((x) => x.onHand <= LOW_STOCK).length}
                href="/inventory"
                testId="tile-stock"
              />
              <Tile
                label={t("ops.dash.unread")}
                value={d.feed.unread}
                href="/notifications"
                testId="tile-unread"
              />
            </ul>
          );
        }}
      </QueryState>
    </section>
  );
}

/** SCR-PR-001 home: requests waiting, today's jobs and events, above the booking inbox. */
export function ProfessionalDashboard() {
  const { t } = useOps();
  const q = useOpsQuery(async (ops) => {
    const [bookings, events, feed] = await Promise.all([
      ops.listBookings(),
      ops.listEvents(),
      ops.listNotifications(),
    ]);
    return { bookings, events, feed };
  });
  return (
    <section aria-labelledby="dash-title" className="ops-view">
      <h2 id="dash-title" className="bp-visually-hidden">
        {t("ops.dash.title")}
      </h2>
      <QueryState query={q} emptyTitle="">
        {(d) => (
          <ul className="ops-tiles" aria-label={t("ops.dash.title")} data-testid="dashboard">
            <Tile
              label={t("ops.dash.requests")}
              value={d.bookings.filter((b) => b.state === "PENDING_ACCEPTANCE").length}
              href="/"
              testId="tile-requests"
            />
            <Tile
              label={t("ops.dash.upcoming")}
              value={
                d.bookings.filter((b) => ["CONFIRMED", "CHECKED_IN", "IN_PROGRESS"].includes(b.state)).length
              }
              href="/calendar"
              testId="tile-upcoming"
            />
            <Tile label={t("ops.dash.events")} value={d.events.length} href="/events" testId="tile-events" />
            <Tile
              label={t("ops.dash.unread")}
              value={d.feed.unread}
              href="/notifications"
              testId="tile-unread"
            />
          </ul>
        )}
      </QueryState>
    </section>
  );
}

const KINDS: ItemKind[] = ["PRODUCT", "RENTAL", "SERVICE", "PACKAGE"];

/**
 * SCR-PA-003/004/015/017 and SCR-PR-004: the organization's listings. Price and visibility are
 * edited here; stock stays on the inventory page. Variants and availability rules are not modelled.
 */
export function CatalogView({
  kinds = KINDS,
  titleKey = "ops.catalog.title",
  providerId,
  embedded = false,
}: {
  kinds?: ItemKind[];
  titleKey?: MessageKey;
  /** Only this provider's listings (the platform's partner detail). */
  providerId?: string;
  /** Rendered inside another page: a section heading instead of the page heading. */
  embedded?: boolean;
}) {
  const { t, actor } = useOps();
  const q = useOpsQuery((ops) => ops.listListings(), can(actor, "catalog.read"));
  if (!can(actor, "catalog.read")) return <Forbidden title={t(titleKey)} />;
  // Providers edit price and visibility; the platform only moderates visibility (ADR-023).
  const mode: ListingMode = can(actor, "catalog.edit")
    ? "edit"
    : can(actor, "catalog.moderate")
      ? "moderate"
      : "read";
  const shown = (d: CatalogListing[]) =>
    d.filter((l) => kinds.includes(l.kind) && (!providerId || l.providerId === providerId));
  const Heading = embedded ? "h2" : "h1";
  return (
    <section aria-labelledby="cat-title" className={embedded ? "ops-group" : "ops-view"}>
      <Heading id="cat-title">{t(titleKey)}</Heading>
      <p className="ops-muted">
        {t(mode === "moderate" ? "ops.catalog.moderateIntro" : "ops.catalog.intro")}
      </p>
      <QueryState query={q} isEmpty={(d) => shown(d).length === 0} emptyTitle={t("ops.catalog.empty")}>
        {(d) => (
          <ul className="ops-cards" data-testid="catalog-list">
            {shown(d).map((l) => (
              <ListingCard
                key={`${l.id}:${l.version}`}
                listing={l}
                mode={mode}
                showProvider={!actor.organizationId && !providerId}
              />
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

type ListingMode = "edit" | "moderate" | "read";

function ListingCard({
  listing: l,
  mode,
  showProvider,
}: {
  listing: CatalogListing;
  mode: ListingMode;
  showProvider: boolean;
}) {
  const { t, ops, money, showToast, errorText, refresh } = useOps();
  const [price, setPrice] = useState((l.price.minorUnits / 100).toFixed(2));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<"save" | "toggle" | null>(null);

  const send = async (kind: "save" | "toggle", patch: { priceMinor?: number; active?: boolean }) => {
    setBusy(kind);
    try {
      await ops.updateListing(l.id, patch, l.version);
      showToast(t("ops.catalog.saved"));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };
  const save = () => {
    const m = /^\d{1,5}(\.\d{1,2})?$/.exec(price.trim());
    const minor = m ? Math.round(Number(price) * 100) : NaN;
    if (!m || minor < 1 || minor > 1_000_000) return setError(t("ops.catalog.priceInvalid"));
    if (minor === l.price.minorUnits) return setError(t("ops.catalog.unchanged"));
    void send("save", { priceMinor: minor });
  };

  const toggle = (
    <Button
      type="button"
      variant="secondary"
      loading={busy === "toggle"}
      disabled={!!busy}
      onClick={() => void send("toggle", { active: !l.active })}
      data-testid="listing-toggle"
    >
      {l.active ? t("ops.catalog.hide") : t("ops.catalog.show")}
    </Button>
  );

  return (
    <li className="ops-card" data-testid={`listing-${l.id}`}>
      <div className="ops-card__head">
        <strong>{l.title}</strong>
        <StatusBadge
          tone={l.active ? "success" : "neutral"}
          label={l.active ? t("ops.catalog.active") : t("ops.catalog.hidden")}
        />
      </div>
      <p className="ops-muted">
        {showProvider ? `${providerName(l.providerId)} · ` : ""}
        {t(`catalog.kind.${l.kind}`)} · {money(l.price.minorUnits)}
        {l.available !== null ? ` · ${t("ops.catalog.stock", { n: l.available })}` : ""}
      </p>
      {mode === "edit" ? (
        <form
          className="ops-inline-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <TextField
            label={t("ops.catalog.price", { item: l.title })}
            inputMode="decimal"
            value={price}
            error={error}
            onChange={(e) => {
              setPrice(e.target.value);
              setError(undefined);
            }}
            data-testid="listing-price"
          />
          <div className="ops-actions">
            <Button type="submit" loading={busy === "save"} disabled={!!busy} data-testid="listing-save">
              {t("ops.catalog.savePrice")}
            </Button>
            {toggle}
          </div>
        </form>
      ) : mode === "moderate" ? (
        <div className="ops-actions">{toggle}</div>
      ) : null}
    </li>
  );
}

/** SCR-PA-022, SCR-PR-022: new work and customer decisions for this organization. */
export function ProviderNotificationsView({
  emptyBodyKey = "ops.notify.emptyBody",
}: { emptyBodyKey?: MessageKey } = {}) {
  const { t, ops, dateTime, showToast, errorText, refresh } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery((o) => o.listNotifications());
  const [busy, setBusy] = useState(false);
  const markAll = async (top: number) => {
    setBusy(true);
    try {
      await ops.markNotificationsRead(top);
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  return (
    <section aria-labelledby="nt-title" className="ops-view">
      <div className="ops-view__head">
        <h1 id="nt-title">{t("notify.title")}</h1>
        {q.data?.unread ? (
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => void markAll(q.data!.items[0]!.sequence)}
            data-testid="notify-read-all"
          >
            {t("notify.markAll")}
          </Button>
        ) : null}
      </div>
      <QueryState
        query={q}
        isEmpty={(d) => d.items.length === 0}
        emptyTitle={t("notify.empty")}
        emptyBody={t(emptyBodyKey)}
      >
        {(d) => (
          <ul className="ops-list" data-testid="notify-list">
            {d.items.map((n) => (
              <li key={n.id} data-testid="notification" data-read={n.read}>
                <L href={n.href}>{t(`ops.notify.${n.type}` as MessageKey, n.params)}</L>
                {!n.read ? (
                  <>
                    {" "}
                    <StatusBadge tone="brand" label={t("notify.unread")} />
                  </>
                ) : null}
                <span className="ops-muted"> · {dateTime(n.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

/** SCR-PA-020, SCR-PR-011/024: who is in the organization and what each role may do. Read-only. */
export function TeamView() {
  const { t, actor } = useOps();
  const q = useOpsQuery((ops) => ops.listTeam());
  const org = PROVIDERS.find((p) => p.id === actor.organizationId);
  return (
    <section aria-labelledby="team-title" className="ops-view">
      <h1 id="team-title">{t("ops.team.title")}</h1>
      {org ? <p className="ops-muted">{org.name}</p> : null}
      <QueryState query={q} isEmpty={(d) => d.length === 0} emptyTitle={t("ops.team.empty")}>
        {(members) => (
          <ul className="ops-list" data-testid="team-list">
            {members.map((m) => (
              <li key={m.id}>
                <strong>{m.name}</strong> · {t(`role.${m.role}`)}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <div className="ops-group">
        <h2>{t("ops.team.permissions", { role: t(`role.${actor.role}`) })}</h2>
        <ul className="ops-lines" data-testid="team-permissions">
          {ROLE_ACTIONS[actor.role].map((a) => (
            <li key={a}>{t(`ops.action.${a.replace(".", "_")}` as MessageKey)}</li>
          ))}
        </ul>
        <p className="ops-muted">{t("ops.team.readOnly")}</p>
      </div>
    </section>
  );
}

/**
 * SCR-PR-013/014/019 (and partners' event view): events this organization supplies, with the
 * change requests that touch it. The organizer's chat stays between the organizer and the events team.
 */
export function ProviderEventsView() {
  const { t, actor } = useOps();
  const q = useOpsQuery(
    async (ops) => {
      const [events, revisions, orders, bookings] = await Promise.all([
        ops.listEvents(),
        ops.listEventRevisions(),
        ops.listOrders(),
        can(actor, "booking.read") ? ops.listBookings() : Promise.resolve([]),
      ]);
      // A service order is worked as its booking, so it links to the booking detail.
      const bookingFor = Object.fromEntries(bookings.map((b) => [b.orderId, b.id]));
      return { events, revisions, orders, bookingFor };
    },
    can(actor, "event.read")
  );
  if (!can(actor, "event.read")) return <Forbidden title={t("ops.pevents.title")} />;
  return (
    <section aria-labelledby="pev-title" className="ops-view">
      <h1 id="pev-title">{t("ops.pevents.title")}</h1>
      <p className="ops-muted">{t("ops.pevents.intro")}</p>
      <QueryState
        query={q}
        isEmpty={(d) => d.events.length === 0}
        emptyTitle={t("ops.pevents.empty")}
        emptyBody={t("ops.pevents.emptyBody")}
      >
        {(d) => (
          <ul className="ops-cards" data-testid="provider-events">
            {d.events.map((e) => (
              <ProviderEventCard
                key={e.id}
                event={e}
                orders={d.orders.filter((o) => e.orderIds.includes(o.id))}
                bookingFor={d.bookingFor}
                revisions={d.revisions.filter((r) => r.eventId === e.id)}
              />
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

function ProviderEventCard({
  event: e,
  orders,
  revisions,
  bookingFor,
}: {
  event: EventRecord;
  orders: Order[];
  revisions: EventRevision[];
  bookingFor: Record<string, string>;
}) {
  const { t, dateTime, actor } = useOps();
  const L = useOpsLink();
  const mine = revisions.filter((r) => r.impact.affectedProviderIds.includes(actor.organizationId ?? ""));
  return (
    <li className="ops-card" id={`pevent-${e.id}`} data-testid={`pevent-${e.id}`}>
      <div className="ops-card__head">
        <strong>{e.details.title}</strong>
        <StatusBadge tone={eventTone(e.state)} label={t(`eventState.${e.state}`)} />
      </div>
      <p>
        {dateTime(e.details.dateTime)} · {e.details.venue} · {t("event.guests")}: {e.details.guestCount} ·{" "}
        {t("event.durationHours", { hours: e.details.durationHours })}
      </p>
      <p className="ops-muted">{t("event.version", { version: e.version })}</p>
      <h2 className="ops-subhead">{t("ops.pevents.yourOrders")}</h2>
      <ul className="ops-lines" data-testid="pevent-orders">
        {orders.map((o) => (
          <li key={o.id}>
            <L href={bookingFor[o.id] ? `/bookings/${bookingFor[o.id]}` : `/orders/${o.id}`}>
              {shortId(o.id)}
            </L>{" "}
            <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} /> ·{" "}
            {o.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")}
          </li>
        ))}
      </ul>
      <h2 className="ops-subhead">{t("ops.pevents.changes")}</h2>
      {mine.length === 0 ? (
        <p className="ops-muted">{t("ops.pevents.noChanges")}</p>
      ) : (
        <ul className="ops-lines" data-testid="pevent-changes">
          {mine.map((r) => (
            <li key={r.id} data-testid={`pevent-change-${r.state}`}>
              <StatusBadge tone={revisionTone(r.state)} label={t(`revision.${r.state}`)} /> ·{" "}
              {dateTime(r.createdAt)}
              <RevisionImpactList revision={r} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** SCR-PA-023: simple counts from the organization's own simulated orders. No forecasts or pricing advice. */
export function AnalyticsView() {
  const { t, money } = useOps();
  const q = useOpsQuery((ops) => ops.listOrders());
  return (
    <section aria-labelledby="an-title" className="ops-view">
      <h1 id="an-title">{t("ops.analytics.title")}</h1>
      <p className="ops-muted">{t("ops.analytics.intro")}</p>
      <QueryState
        query={q}
        isEmpty={(d) => d.length === 0}
        emptyTitle={t("ops.orders.empty")}
        emptyBody={t("ops.analytics.emptyBody")}
      >
        {(orders) => {
          const fulfilled = orders.filter((o) => o.state === "FULFILLED");
          const decided = orders.filter((o) => o.state !== "CREATED");
          const declined = orders.filter((o) => o.state === "REJECTED").length;
          const items = new Map<string, number>();
          for (const o of orders)
            if (o.state !== "REJECTED" && o.state !== "CANCELLED")
              for (const l of o.lines) items.set(l.title, (items.get(l.title) ?? 0) + l.quantity);
          const top = [...items].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5);
          return (
            <>
              <dl className="ops-stats" data-testid="analytics">
                <div>
                  <dt>{t("ops.analytics.orders")}</dt>
                  <dd data-testid="an-orders">{orders.length}</dd>
                </div>
                <div>
                  <dt>{t("ops.analytics.fulfilled")}</dt>
                  <dd data-testid="an-fulfilled">{fulfilled.length}</dd>
                </div>
                <div>
                  <dt>{t("ops.analytics.acceptance")}</dt>
                  <dd data-testid="an-acceptance">
                    {decided.length
                      ? `${Math.round(((decided.length - declined) / decided.length) * 100)}%`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>{t("ops.analytics.sales")}</dt>
                  <dd data-testid="an-sales">
                    {money(fulfilled.reduce((n, o) => n + o.total.minorUnits, 0))}
                  </dd>
                </div>
              </dl>
              <div className="ops-group">
                <h2>{t("ops.analytics.top")}</h2>
                <ol className="ops-lines" data-testid="an-top">
                  {top.map(([title, n]) => (
                    <li key={title}>
                      {title} · {n}
                    </li>
                  ))}
                </ol>
              </div>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

/** SCR-PA-024, SCR-PR-002/023: the organization's profile. Editing identity or legal details is out of scope. */
export function OrgSettingsView() {
  const { t, actor, actors } = useOps();
  const org = PROVIDERS.find((p) => p.id === actor.organizationId);
  return (
    <section aria-labelledby="org-title" className="ops-view">
      <h1 id="org-title">{t("ops.org.title")}</h1>
      {org ? (
        <dl className="ops-stats" data-testid="org-profile">
          <div>
            <dt>{t("ops.org.name")}</dt>
            <dd>{org.name}</dd>
          </div>
          <div>
            <dt>{t("ops.org.confirmation")}</dt>
            <dd>{t(`ops.org.mode.${org.confirmationMode}`)}</dd>
          </div>
          <div>
            <dt>{t("ops.org.you")}</dt>
            <dd>
              {actor.name} · {t(`role.${actor.role}`)}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="ops-muted">{t("ops.org.none")}</p>
      )}
      <div className="ops-group">
        <h2>{t("ops.org.switch")}</h2>
        <p className="ops-muted">{t("ops.org.switchHelp", { count: actors.length })}</p>
      </div>
      <p className="ops-muted">{t("ops.org.fictional")}</p>
    </section>
  );
}
