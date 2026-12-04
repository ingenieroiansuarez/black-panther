"use client";

import type { Actor, Role } from "@bp/contracts";
import { can, ROLE_ACTIONS, type OpsAction } from "@bp/domain";
import { catalogs, locales, type MessageKey } from "@bp/i18n";
import {
  isSharedApi,
  listScenarios,
  runScenario,
  type ScenarioInfo,
  type ScenarioRun,
} from "@bp/simulator-sdk";
import { Button, StatusBadge } from "@bp/ui-web";
import { useEffect, useState } from "react";
import { useOps, useOpsQuery } from "../provider";
import { QueryState, useOpsLink } from "../shell";
import { deliveryTone } from "./dispatch";
import { Forbidden } from "./events";
import { orderTone, providerName, shortId } from "./orders";
import { CatalogView } from "./provider";

const ROLES: readonly Role[] = [
  "CUSTOMER",
  "PARTNER_STAFF",
  "PROFESSIONAL",
  "DRIVER",
  "DISPATCHER",
  "SUPPORT_AGENT",
  "ORG_ADMIN",
];
const ACTIVE_DELIVERY = ["ASSIGNED", "AT_PICKUP", "PICKED_UP", "IN_TRANSIT", "AT_DROPOFF", "RETURNING"];
const CLOSED_ORDER = ["FULFILLED", "REJECTED", "CANCELLED", "FULFILLMENT_FAILED"];

function Permissions({ role, testId }: { role: Role; testId: string }) {
  const { t } = useOps();
  const actions = ROLE_ACTIONS[role];
  if (actions.length === 0) return <p className="ops-muted">{t("ops.users.noOpsActions")}</p>;
  return (
    <ul className="ops-lines" data-testid={testId}>
      {actions.map((a: OpsAction) => (
        <li key={a}>{t(`ops.action.${a.replace(".", "_")}` as MessageKey)}</li>
      ))}
    </ul>
  );
}

/* ---------- Drivers (SCR-AD-006/007) ---------- */

export function DriversView() {
  const { t, actor } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(
    async (ops) => {
      const [drivers, deliveries] = await Promise.all([ops.listDrivers(), ops.listDeliveries()]);
      return { drivers, deliveries };
    },
    can(actor, "delivery.assign")
  );
  if (!can(actor, "delivery.assign")) return <Forbidden title={t("ops.drivers.title")} />;
  return (
    <section aria-labelledby="drv-title" className="ops-view">
      <h1 id="drv-title">{t("ops.drivers.title")}</h1>
      <p className="ops-muted">{t("ops.drivers.intro")}</p>
      <QueryState query={q} isEmpty={(d) => d.drivers.length === 0} emptyTitle={t("ops.drivers.empty")}>
        {(d) => (
          <div className="ops-table-wrap" tabIndex={0} role="region" aria-labelledby="drv-title">
            <table className="ops-table" data-testid="drivers-list">
              <thead>
                <tr>
                  <th scope="col">{t("ops.col.driver")}</th>
                  <th scope="col">{t("ops.col.state")}</th>
                  <th scope="col">{t("ops.drivers.active")}</th>
                  <th scope="col">{t("ops.drivers.delivered")}</th>
                </tr>
              </thead>
              <tbody>
                {d.drivers.map((x) => {
                  const active = d.deliveries.find((del) => del.id === x.activeDeliveryId);
                  return (
                    <tr key={x.actor.id} data-testid={`driver-${x.actor.id}`}>
                      <td>
                        <L href={`/drivers/${x.actor.id}`}>{x.actor.name}</L>
                      </td>
                      <td>
                        <StatusBadge
                          tone={x.online ? "success" : "neutral"}
                          label={t(x.online ? "ops.drivers.online" : "ops.drivers.offline")}
                        />
                      </td>
                      <td>{active ? `${t("ops.col.order")} ${shortId(active.orderId)}` : "—"}</td>
                      <td>
                        {
                          d.deliveries.filter(
                            (del) => del.driverId === x.actor.id && del.state === "DELIVERED"
                          ).length
                        }
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}

export function DriverDetailView({ id }: { id: string }) {
  const { t, actor, dateTime } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(
    async (ops) => {
      const [drivers, deliveries] = await Promise.all([ops.listDrivers(), ops.listDeliveries()]);
      return {
        driver: drivers.find((x) => x.actor.id === id) ?? null,
        jobs: deliveries.filter((d) => d.driverId === id || d.assignments.some((a) => a.driverId === id)),
      };
    },
    can(actor, "delivery.assign")
  );
  if (!can(actor, "delivery.assign")) return <Forbidden title={t("ops.drivers.title")} />;
  return (
    <section aria-labelledby="drd-title" className="ops-view">
      <p>
        <L href="/drivers">{t("ops.drivers.back")}</L>
      </p>
      <h1 id="drd-title">{q.data?.driver?.actor.name ?? t("ops.drivers.title")}</h1>
      <QueryState query={q} isEmpty={(d) => !d.driver} emptyTitle={t("ops.drivers.notFound")}>
        {(d) => (
          <>
            <dl className="ops-stats" data-testid="driver-detail">
              <div>
                <dt>{t("ops.col.state")}</dt>
                <dd>{t(d.driver!.online ? "ops.drivers.online" : "ops.drivers.offline")}</dd>
              </div>
              <div>
                <dt>{t("ops.drivers.delivered")}</dt>
                <dd>{d.jobs.filter((j) => j.driverId === id && j.state === "DELIVERED").length}</dd>
              </div>
              <div>
                <dt>{t("ops.drivers.failed")}</dt>
                <dd>
                  {
                    d.jobs.filter(
                      (j) =>
                        j.driverId === id && ["DELIVERY_FAILED", "RETURNING", "RETURNED"].includes(j.state)
                    ).length
                  }
                </dd>
              </div>
            </dl>
            <div className="ops-group">
              <h2>{t("ops.drivers.jobs")}</h2>
              {d.jobs.length === 0 ? (
                <p className="ops-muted">{t("ops.drivers.noJobs")}</p>
              ) : (
                <ul className="ops-lines" data-testid="driver-jobs">
                  {d.jobs.map((j) => (
                    <li key={j.id}>
                      <L href={`/orders/${j.orderId}`}>
                        {t("ops.col.order")} {shortId(j.orderId)}
                      </L>{" "}
                      <StatusBadge
                        tone={j.driverId === id ? deliveryTone(j.state) : "neutral"}
                        label={j.driverId === id ? t(`delivery.${j.state}`) : t("ops.drivers.reassigned")}
                      />{" "}
                      · {providerName(j.providerId)} · {dateTime(j.updatedAt)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="ops-muted">{t("ops.drivers.noMap")}</p>
          </>
        )}
      </QueryState>
    </section>
  );
}

/* ---------- Partners (SCR-AD-016/017/018) ---------- */

export function PartnersView() {
  const { t, actor } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(
    async (ops) => {
      const [dir, listings, orders] = await Promise.all([
        ops.listDirectory(),
        can(actor, "catalog.read") ? ops.listListings() : Promise.resolve([]),
        ops.listOrders(),
      ]);
      return { providers: dir.providers, listings, orders };
    },
    can(actor, "directory.read")
  );
  if (!can(actor, "directory.read")) return <Forbidden title={t("ops.partners.title")} />;
  return (
    <section aria-labelledby="pt-title" className="ops-view">
      <h1 id="pt-title">{t("ops.partners.title")}</h1>
      <p className="ops-muted">{t("ops.partners.intro")}</p>
      <QueryState query={q} isEmpty={(d) => d.providers.length === 0} emptyTitle={t("ops.partners.empty")}>
        {(d) => (
          <div className="ops-table-wrap" tabIndex={0} role="region" aria-labelledby="pt-title">
            <table className="ops-table" data-testid="partners-list">
              <thead>
                <tr>
                  <th scope="col">{t("ops.col.provider")}</th>
                  <th scope="col">{t("ops.org.confirmation")}</th>
                  <th scope="col">{t("ops.partners.listings")}</th>
                  <th scope="col">{t("ops.partners.openOrders")}</th>
                </tr>
              </thead>
              <tbody>
                {d.providers.map((p) => {
                  const mine = d.listings.filter((l) => l.providerId === p.id);
                  return (
                    <tr key={p.id} data-testid={`partner-${p.id}`}>
                      <td>
                        <L href={`/partners/${p.id}`}>{p.name}</L>
                      </td>
                      <td>{t(`ops.org.mode.${p.confirmationMode}`)}</td>
                      <td>
                        {t("ops.partners.listingCount", {
                          visible: mine.filter((l) => l.active).length,
                          hidden: mine.filter((l) => !l.active).length,
                        })}
                      </td>
                      <td>
                        {
                          d.orders.filter((o) => o.providerId === p.id && !CLOSED_ORDER.includes(o.state))
                            .length
                        }
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}

export function PartnerDetailView({ id }: { id: string }) {
  const { t, actor, money } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(
    async (ops) => {
      const [dir, orders] = await Promise.all([ops.listDirectory(), ops.listOrders()]);
      return {
        provider: dir.providers.find((p) => p.id === id) ?? null,
        team: dir.actors.filter((a) => a.organizationId === id),
        orders: orders.filter((o) => o.providerId === id),
      };
    },
    can(actor, "directory.read")
  );
  if (!can(actor, "directory.read")) return <Forbidden title={t("ops.partners.title")} />;
  return (
    <section aria-labelledby="ptd-title" className="ops-view">
      <p>
        <L href="/partners">{t("ops.partners.back")}</L>
      </p>
      <h1 id="ptd-title">{q.data?.provider?.name ?? t("ops.partners.title")}</h1>
      <QueryState query={q} isEmpty={(d) => !d.provider} emptyTitle={t("ops.partners.notFound")}>
        {(d) => (
          <>
            <dl className="ops-stats" data-testid="partner-detail">
              <div>
                <dt>{t("ops.org.confirmation")}</dt>
                <dd>{t(`ops.org.mode.${d.provider!.confirmationMode}`)}</dd>
              </div>
              <div>
                <dt>{t("ops.partners.openOrders")}</dt>
                <dd>{d.orders.filter((o) => !CLOSED_ORDER.includes(o.state)).length}</dd>
              </div>
              <div>
                <dt>{t("ops.analytics.orders")}</dt>
                <dd>{d.orders.length}</dd>
              </div>
            </dl>
            <div className="ops-group">
              <h2>{t("ops.team.title")}</h2>
              <ul className="ops-list" data-testid="partner-team">
                {d.team.map((m) => (
                  <li key={m.id}>
                    <L href={`/users/${m.id}`}>{m.name}</L> · {t(`role.${m.role}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="ops-group">
              <h2>{t("ops.partners.recentOrders")}</h2>
              {d.orders.length === 0 ? (
                <p className="ops-muted">{t("ops.orders.empty")}</p>
              ) : (
                <ul className="ops-lines" data-testid="partner-orders">
                  {d.orders.slice(0, 10).map((o) => (
                    <li key={o.id}>
                      <L href={`/orders/${o.id}`}>{shortId(o.id)}</L>{" "}
                      <StatusBadge tone={orderTone(o.state)} label={t(`status.${o.state}`)} /> ·{" "}
                      {money(o.total.minorUnits)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {can(actor, "catalog.read") ? (
              <CatalogView providerId={id} embedded titleKey="ops.partners.listingsTitle" />
            ) : null}
          </>
        )}
      </QueryState>
    </section>
  );
}

/* ---------- Users and roles (SCR-AD-019/020/021) ---------- */

export function UsersView() {
  const { t, actor } = useOps();
  const L = useOpsLink();
  const [role, setRole] = useState<Role | "ALL">("ALL");
  const q = useOpsQuery((ops) => ops.listDirectory(), can(actor, "directory.read"));
  if (!can(actor, "directory.read")) return <Forbidden title={t("ops.users.title")} />;
  const orgName = (a: Actor) => (a.organizationId ? providerName(a.organizationId) : t("ops.users.platform"));
  return (
    <section aria-labelledby="us-title" className="ops-view">
      <h1 id="us-title">{t("ops.users.title")}</h1>
      <p className="ops-muted">{t("ops.users.intro")}</p>
      <label className="ops-filter">
        {t("ops.users.filter")}{" "}
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as Role | "ALL")}
          data-testid="user-filter"
        >
          <option value="ALL">{t("ops.users.allRoles")}</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`role.${r}`)}
            </option>
          ))}
        </select>
      </label>
      <QueryState query={q} isEmpty={(d) => d.actors.length === 0} emptyTitle={t("ops.users.empty")}>
        {(d) => {
          const rows = d.actors.filter((a) => role === "ALL" || a.role === role);
          return (
            <div className="ops-table-wrap" tabIndex={0} role="region" aria-labelledby="us-title">
              <table className="ops-table" data-testid="users-list">
                <thead>
                  <tr>
                    <th scope="col">{t("ops.users.name")}</th>
                    <th scope="col">{t("ops.users.role")}</th>
                    <th scope="col">{t("ops.users.org")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id} data-testid="user-row">
                      <td>
                        <L href={`/users/${a.id}`}>{a.name}</L>
                      </td>
                      <td>{t(`role.${a.role}`)}</td>
                      <td>{orgName(a)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}
      </QueryState>
      <div className="ops-group">
        <h2>{t("ops.users.matrix")}</h2>
        <p className="ops-muted">{t("ops.team.readOnly")}</p>
        <div className="ops-table-wrap" tabIndex={0} role="region" aria-label={t("ops.users.matrix")}>
          <table className="ops-table" data-testid="role-matrix">
            <thead>
              <tr>
                <th scope="col">{t("ops.users.role")}</th>
                <th scope="col">{t("ops.users.permissions")}</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((r) => (
                <tr key={r}>
                  <th scope="row">{t(`role.${r}`)}</th>
                  <td>{ROLE_ACTIONS[r].length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export function UserDetailView({ id }: { id: string }) {
  const { t, actor } = useOps();
  const L = useOpsLink();
  const q = useOpsQuery(
    async (ops) => (await ops.listDirectory()).actors.find((a) => a.id === id) ?? null,
    can(actor, "directory.read")
  );
  if (!can(actor, "directory.read")) return <Forbidden title={t("ops.users.title")} />;
  return (
    <section aria-labelledby="ud-title" className="ops-view">
      <p>
        <L href="/users">{t("ops.users.back")}</L>
      </p>
      <h1 id="ud-title">{q.data?.name ?? t("ops.users.title")}</h1>
      <QueryState query={q} isEmpty={(d) => !d} emptyTitle={t("ops.users.notFound")}>
        {(u) => (
          <>
            <dl className="ops-stats" data-testid="user-detail">
              <div>
                <dt>{t("ops.users.role")}</dt>
                <dd>{t(`role.${u!.role}`)}</dd>
              </div>
              <div>
                <dt>{t("ops.users.org")}</dt>
                <dd>
                  {u!.organizationId ? (
                    <L href={`/partners/${u!.organizationId}`}>{providerName(u!.organizationId)}</L>
                  ) : (
                    t("ops.users.platform")
                  )}
                </dd>
              </div>
            </dl>
            <div className="ops-group">
              <h2>{t("ops.team.permissions", { role: t(`role.${u!.role}`) })}</h2>
              <Permissions role={u!.role} testId="user-permissions" />
            </div>
            <p className="ops-muted">{t("ops.users.privacy")}</p>
          </>
        )}
      </QueryState>
    </section>
  );
}

/** SCR-AD-038: who you are acting as, and what that role may do. */
export function AdminProfileView() {
  const { t, actor, actors } = useOps();
  return (
    <section aria-labelledby="ap-title" className="ops-view">
      <h1 id="ap-title">{t("ops.profile.title")}</h1>
      <dl className="ops-stats" data-testid="admin-profile">
        <div>
          <dt>{t("ops.org.you")}</dt>
          <dd>
            {actor.name} · {t(`role.${actor.role}`)}
          </dd>
        </div>
      </dl>
      <div className="ops-group">
        <h2>{t("ops.team.permissions", { role: t(`role.${actor.role}`) })}</h2>
        <Permissions role={actor.role} testId="profile-permissions" />
      </div>
      <p className="ops-muted">{t("ops.org.switchHelp", { count: actors.length })}</p>
    </section>
  );
}

/* ---------- Platform metrics (SCR-AD-032) ---------- */

export function PlatformAnalyticsView() {
  const { t, actor, money } = useOps();
  const q = useOpsQuery(async (ops) => {
    const [orders, deliveries, bookings, tickets, events] = await Promise.all([
      ops.listOrders(),
      ops.listDeliveries(),
      ops.listBookings(),
      can(actor, "ticket.read") ? ops.listTickets() : Promise.resolve([]),
      can(actor, "event.read") ? ops.listEvents() : Promise.resolve([]),
    ]);
    return { orders, deliveries, bookings, tickets, events };
  });
  if (actor.organizationId || !can(actor, "order.read") || !can(actor, "booking.read"))
    return <Forbidden title={t("ops.metrics.title")} />;
  return (
    <section aria-labelledby="mt-title" className="ops-view">
      <h1 id="mt-title">{t("ops.metrics.title")}</h1>
      <p className="ops-muted">{t("ops.metrics.intro")}</p>
      <QueryState query={q} emptyTitle="">
        {(d) => {
          const fulfilled = d.orders.filter((o) => o.state === "FULFILLED");
          const stats: [MessageKey, string, string][] = [
            ["ops.metrics.orders", String(d.orders.length), "m-orders"],
            [
              "ops.metrics.open",
              String(d.orders.filter((o) => !CLOSED_ORDER.includes(o.state)).length),
              "m-open",
            ],
            ["ops.metrics.fulfilled", String(fulfilled.length), "m-fulfilled"],
            ["ops.metrics.sales", money(fulfilled.reduce((n, o) => n + o.total.minorUnits, 0)), "m-sales"],
            [
              "ops.metrics.onRoad",
              String(d.deliveries.filter((x) => ACTIVE_DELIVERY.includes(x.state)).length),
              "m-onroad",
            ],
            [
              "ops.metrics.failed",
              String(
                d.deliveries.filter((x) => ["DELIVERY_FAILED", "RETURNING", "RETURNED"].includes(x.state))
                  .length
              ),
              "m-failed",
            ],
            [
              "ops.metrics.bookings",
              String(d.bookings.filter((b) => b.state === "CONFIRMED").length),
              "m-bookings",
            ],
            [
              "ops.metrics.tickets",
              String(d.tickets.filter((x) => !["RESOLVED", "CLOSED"].includes(x.state)).length),
              "m-tickets",
            ],
            ["ops.metrics.events", String(d.events.length), "m-events"],
          ];
          return (
            <dl className="ops-stats" data-testid="metrics">
              {stats.map(([k, v, id]) => (
                <div key={id} className="ops-stat">
                  <dt>{t(k)}</dt>
                  <dd data-testid={id}>{v}</dd>
                </div>
              ))}
            </dl>
          );
        }}
      </QueryState>
    </section>
  );
}

/* ---------- Scenario runner (SCR-AD-026/027) ---------- */

export function ScenarioRunnerView() {
  const { t, actor, api, errorText, refresh, showToast, account } = useOps();
  // The storyboard runner lives in the simulator; the API has no scenario runner yet.
  const shared = isSharedApi(api) && !account ? api : null;
  const [list, setList] = useState<ScenarioInfo[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<ScenarioRun | null>(null);
  useEffect(() => {
    if (!shared) return;
    let live = true;
    listScenarios(shared, actor.id)
      .then((x) => live && setList(x))
      .catch((e: unknown) => live && setError(e));
    return () => {
      live = false;
    };
  }, [shared, actor.id]);

  if (!can(actor, "sim.control")) return <Forbidden title={t("ops.scenarios.title")} />;
  const run = async (id: string) => {
    if (!shared) return;
    setBusy(id);
    setConfirm(null);
    try {
      const r = await runScenario(shared, actor.id, id);
      setResult(r);
      showToast(t(r.status === "PASSED" ? "ops.scenarios.passed" : "ops.scenarios.failed"));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };
  return (
    <section aria-labelledby="sc-title" className="ops-view">
      <h1 id="sc-title">{t("ops.scenarios.title")}</h1>
      <p className="ops-muted">{t("ops.scenarios.intro")}</p>
      {!shared ? (
        <p data-testid="scenarios-local">{t(account ? "ops.scenarios.onApi" : "ops.scenarios.needShared")}</p>
      ) : error ? (
        <div className="ops-error" role="alert" data-testid="view-error">
          {errorText(error)}
        </div>
      ) : !list ? (
        <p className="ops-muted">{t("common.loading")}</p>
      ) : (
        <ul className="ops-cards" data-testid="scenarios">
          {list.map((s) => (
            <li key={s.id} className="ops-card" data-testid={`scenario-${s.id}`}>
              <div className="ops-card__head">
                <strong>
                  {s.id} · {s.title}
                </strong>
                <StatusBadge
                  tone={s.status === "AVAILABLE" ? "info" : "neutral"}
                  label={t(s.status === "AVAILABLE" ? "ops.scenarios.available" : "ops.scenarios.pending")}
                />
              </div>
              {s.reason ? <p className="ops-muted">{s.reason}</p> : null}
              {s.status === "AVAILABLE" ? (
                confirm === s.id ? (
                  <div className="ops-actions" role="group" aria-label={t("ops.scenarios.confirm")}>
                    <p>{t("ops.scenarios.confirm")}</p>
                    <Button onClick={() => void run(s.id)} data-testid="scenario-run-confirm">
                      {t("ops.scenarios.runNow")}
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirm(null)}>
                      {t("ops.cancel")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    loading={busy === s.id}
                    disabled={!!busy}
                    onClick={() => setConfirm(s.id)}
                    data-testid="scenario-run"
                  >
                    {t("ops.scenarios.run")}
                  </Button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {result ? (
        <div className="ops-group" data-testid="scenario-result" aria-live="polite">
          <h2>
            {result.scenarioId} ·{" "}
            {t(result.status === "PASSED" ? "ops.scenarios.passed" : "ops.scenarios.failed")}
          </h2>
          <ul className="ops-lines">
            {result.checks.map((c, i) => (
              <li key={i}>
                <StatusBadge
                  tone={c.ok ? "success" : "danger"}
                  label={t(c.ok ? "ops.scenarios.ok" : "ops.scenarios.notOk")}
                />{" "}
                {c.label}
                {c.detail ? ` · ${c.detail}` : ""}
              </li>
            ))}
            {result.replay ? (
              <li data-testid="scenario-replay">
                {t(result.replay.matchesLive ? "ops.scenarios.replayOk" : "ops.scenarios.replayBad")}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/* ---------- System: integrations, flags, health, languages (SCR-AD-033..037) ---------- */

/** Every external dependency the product will need, and what stands in for it in the prototype. */
const INTEGRATIONS: { key: string; state: "SIMULATED" | "NOT_CONNECTED" | "LOCAL" }[] = [
  { key: "payments", state: "SIMULATED" },
  { key: "wallet", state: "SIMULATED" },
  { key: "ageVerification", state: "SIMULATED" },
  { key: "deliveryVerification", state: "SIMULATED" },
  { key: "ai", state: "LOCAL" },
  { key: "maps", state: "NOT_CONNECTED" },
  { key: "messaging", state: "NOT_CONNECTED" },
  { key: "identity", state: "SIMULATED" },
];

export function SystemView() {
  const { t, actor, api, account } = useOps();
  const shared = isSharedApi(api) ? api : null;
  const [health, setHealth] = useState<"CHECKING" | "OK" | "DOWN" | "LOCAL">(shared ? "CHECKING" : "LOCAL");
  useEffect(() => {
    if (!shared) return;
    let live = true;
    // The API answers readiness with a status; the simulator with ok.
    fetch(`${shared.baseUrl}/v1/health${account ? "/ready" : ""}`)
      .then((r) => r.json())
      .then(
        (j: { data?: { ok?: boolean; status?: string } }) =>
          live && setHealth(j.data?.ok || j.data?.status === "UP" ? "OK" : "DOWN")
      )
      .catch(() => live && setHealth("DOWN"));
    return () => {
      live = false;
    };
  }, [shared, account]);
  if (!can(actor, "sim.control")) return <Forbidden title={t("ops.system.title")} />;
  const enKeys = Object.keys(catalogs.en).length;
  return (
    <section aria-labelledby="sys-title" className="ops-view">
      <h1 id="sys-title">{t("ops.system.title")}</h1>
      <p className="ops-muted">{t("ops.system.intro")}</p>

      <div className="ops-group">
        <h2>{t("ops.system.health")}</h2>
        <p data-testid="system-health">
          <StatusBadge
            tone={health === "OK" ? "success" : health === "DOWN" ? "danger" : "info"}
            label={t(`ops.system.health.${health}`)}
          />{" "}
          {shared ? shared.baseUrl : t("ops.system.inBrowser")}
        </p>
      </div>

      <div className="ops-group">
        <h2>{t("ops.system.integrations")}</h2>
        <div className="ops-table-wrap" tabIndex={0} role="region" aria-label={t("ops.system.integrations")}>
          <table className="ops-table" data-testid="integrations">
            <thead>
              <tr>
                <th scope="col">{t("ops.system.service")}</th>
                <th scope="col">{t("ops.col.state")}</th>
                <th scope="col">{t("ops.system.notes")}</th>
              </tr>
            </thead>
            <tbody>
              {INTEGRATIONS.map((i) => (
                <tr key={i.key}>
                  <th scope="row">{t(`ops.system.int.${i.key}` as MessageKey)}</th>
                  <td>
                    <StatusBadge
                      tone={i.state === "NOT_CONNECTED" ? "neutral" : "info"}
                      label={t(`ops.system.state.${i.state}`)}
                    />
                  </td>
                  <td>{t(`ops.system.int.${i.key}.note` as MessageKey)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ops-group">
        <h2>{t("ops.system.flags")}</h2>
        <p className="ops-muted" data-testid="system-flags">
          {t("ops.system.flagsNone")}
        </p>
      </div>

      <div className="ops-group">
        <h2>{t("ops.system.languages")}</h2>
        <ul className="ops-lines" data-testid="system-languages">
          {locales.map((l) => (
            <li key={l}>
              {l.toUpperCase()} ·{" "}
              {t("ops.system.keys", {
                n: Object.keys(catalogs[l]).length,
                total: enKeys,
              })}
            </li>
          ))}
        </ul>
        <p className="ops-muted">{t("ops.system.languagesNote")}</p>
      </div>
    </section>
  );
}
