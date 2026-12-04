"use client";

import type { Role } from "@bp/contracts";
import { locales, type Locale, type MessageKey } from "@bp/i18n";
import { Button, EmptyState, LoadingSkeleton, PantherMark } from "@bp/ui-web";
import { createContext, useContext, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useOps, useOpsQuery } from "./provider";
import { stepOtherActors } from "@bp/api-client";

export interface NavItem {
  href: string;
  labelKey: MessageKey;
}

/** Minimal link contract so the kit works with next/link or a plain anchor. */
export type LinkComponent = ComponentType<{
  href: string;
  className?: string;
  "aria-current"?: "page";
  children: ReactNode;
}>;

const PlainLink: LinkComponent = ({ children, ...rest }) => <a {...rest}>{children}</a>;

const LinkCtx = createContext<LinkComponent>(PlainLink);
/** The portal's link component (next/link in the apps), so views can link between pages. */
export const useOpsLink = () => useContext(LinkCtx);

export interface OpsShellProps {
  titleKey: MessageKey;
  nav: NavItem[];
  pathname: string;
  linkAs?: LinkComponent;
  /** Roles the person using this portal plays; the simulation console never acts for them. */
  ownRoles: readonly Role[];
  children: ReactNode;
}

export function OpsShell({
  titleKey,
  nav,
  pathname,
  linkAs: L = PlainLink,
  ownRoles,
  children,
}: OpsShellProps) {
  const { t, locale, setLocale, actor, actors, setActorId, toast, ready, account, signOut, simAvailable } =
    useOps();
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      <p className="sim-banner" role="note">
        {t("app.simulationBanner")}
      </p>
      <header className="ops-topbar">
        <div className="ops-brand">
          <PantherMark label="" size={32} />
          <span>
            <span className="ops-brand__name">{t("app.name")}</span>
            <span className="ops-brand__app">{t(titleKey)}</span>
          </span>
        </div>
        <div className="ops-topbar__end">
          {account ? (
            <>
              <span className="ops-field ops-field--inline" data-testid="signed-in-as">
                {t("ops.signedInAs", { name: account.name, role: t(`role.${actor.role}`) })}
              </span>
              <Button
                variant="secondary"
                loading={leaving}
                loadingLabel={t("profile.signingOut")}
                onClick={() => {
                  setLeaving(true);
                  void signOut();
                }}
                data-testid="sign-out"
              >
                {t("profile.signOut")}
              </Button>
            </>
          ) : (
            <label className="ops-field ops-field--inline">
              <span>{t("ops.actingAs")}</span>
              <select
                value={actor.id}
                onChange={(e) => setActorId(e.target.value)}
                data-testid="actor-select"
              >
                {actors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {t(`role.${a.role}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="ops-field ops-field--inline">
            <span className="bp-visually-hidden">{t("nav.language")}</span>
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              data-testid="locale-select"
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <nav aria-label={t("ops.nav.label")} className="ops-nav">
        {nav.map((n) => (
          <L key={n.href} href={n.href} aria-current={pathname === n.href ? "page" : undefined}>
            {t(n.labelKey)}
          </L>
        ))}
      </nav>
      <div className="ops-layout">
        <main id="main" tabIndex={-1} className="ops-main">
          {/* Pages wait for the saved actor, so a reload never flashes another role's view or 403s. */}
          <LinkCtx.Provider value={L}>
            {ready ? children : <p role="status">{t("common.loading")}</p>}
          </LinkCtx.Provider>
        </main>
        {simAvailable ? <SimConsole ownRoles={ownRoles} /> : null}
      </div>
      <div className="toast-region" role="status" aria-live="polite" data-testid="toast">
        {toast ? <div className="toast">{toast}</div> : null}
      </div>
    </>
  );
}

/** Developer console for the simulated backend (docs/10). Acts as Org Admin, clearly labelled. */
export function SimConsole({ ownRoles }: { ownRoles: readonly Role[] }) {
  const { simWorld, sim, t, dateTime, showToast, refresh, tick, errorText, sharedUrl, ready, account } =
    useOps();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    sim.sim
      .clock()
      .then((c) => live && setNow(c.now))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [sim, tick, ready]);

  const run = async (fn: () => Promise<string | void>, refreshAfter = true) => {
    setBusy(true);
    try {
      const msg = await fn();
      showToast(msg ?? t("ops.sim.done"));
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setBusy(false);
      if (refreshAfter) refresh();
    }
  };

  return (
    <aside className="ops-sim" aria-labelledby="ops-sim-title" data-testid="sim-console">
      <h2 id="ops-sim-title">{t("ops.sim.title")}</h2>
      <p className="ops-muted">{t("ops.sim.notice")}</p>
      <p className="ops-muted" data-testid="sim-mode">
        {sharedUrl === undefined
          ? null
          : sharedUrl
            ? t(account ? "ops.sim.api" : "ops.sim.shared", { url: sharedUrl })
            : t("ops.sim.local")}
      </p>
      <p data-testid="sim-clock">{now ? t("ops.sim.clock", { time: dateTime(now) }) : t("common.loading")}</p>
      <div className="ops-sim__actions">
        <Button
          variant="secondary"
          disabled={busy}
          data-testid="sim-demo-delivery"
          onClick={() => void run(() => sim.sim.placeDemoOrder("DELIVERY").then(() => undefined))}
        >
          {t("ops.sim.demoDelivery")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          data-testid="sim-demo-booking"
          onClick={() => void run(() => sim.sim.placeDemoOrder("BARTENDER").then(() => undefined))}
        >
          {t("ops.sim.demoBooking")}
        </Button>
        <Button
          variant="primary"
          disabled={busy}
          data-testid="sim-step"
          onClick={() =>
            void run(async () => {
              const step = await stepOtherActors(simWorld, ownRoles);
              return step
                ? t("ops.sim.stepDone", { actor: step.actorName, action: step.action })
                : t("ops.sim.nothing");
            })
          }
        >
          {t("ops.sim.step")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          data-testid="sim-advance"
          onClick={() => void run(() => sim.sim.advanceClock(60).then(() => undefined))}
        >
          {t("ops.sim.advance")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          data-testid="sim-fault"
          // No refresh afterwards, or the refetch itself would consume the injected fault.
          onClick={() => void run(() => sim.sim.injectFault("NEXT_REQUEST_TIMEOUT"), false)}
        >
          {t("ops.sim.fault")}
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          data-testid="sim-reset"
          onClick={() => void run(() => sim.sim.reset())}
        >
          {t("ops.sim.reset")}
        </Button>
      </div>
    </aside>
  );
}

/** Loading, service error with retry, and empty states shared by every view. */
export function QueryState<T>({
  query,
  isEmpty,
  emptyTitle,
  emptyBody,
  children,
}: {
  query: { data: T | undefined; error: unknown; loading: boolean };
  isEmpty?: (d: T) => boolean;
  emptyTitle: string;
  emptyBody?: string;
  children: (d: T) => ReactNode;
}) {
  const { t, refresh, errorText } = useOps();
  if (query.error)
    return (
      <div className="ops-error" role="alert" data-testid="view-error">
        <p>
          <strong>{t("common.error.title")}</strong> {errorText(query.error)}
        </p>
        <Button variant="secondary" onClick={refresh} data-testid="view-retry">
          {t("common.retry")}
        </Button>
      </div>
    );
  if (query.data === undefined) return <LoadingSkeleton label={t("common.loading")} lines={4} />;
  if (isEmpty?.(query.data)) return <EmptyState title={emptyTitle} body={emptyBody} testId="view-empty" />;
  return <>{children(query.data)}</>;
}

/** Re-exported so views can share one query hook signature. */
export { useOpsQuery };
