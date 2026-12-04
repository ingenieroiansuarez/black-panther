"use client";

import { ACTOR } from "@bp/api-client";
import { OpsProvider, OpsShell, OpsSignIn, type LinkComponent, type NavItem } from "@bp/ops-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Module-level constants keep provider inputs referentially stable across renders.
const ACTOR_IDS: string[] = [ACTOR.dispatcher, ACTOR.support, ACTOR.orgAdmin];
const OWN_ROLES = ["DISPATCHER"] as const;
const NAV: NavItem[] = [
  { href: "/", labelKey: "ops.nav.overview" },
  { href: "/notifications", labelKey: "ops.nav.notifications" },
  { href: "/dispatch", labelKey: "ops.nav.dispatch" },
  { href: "/drivers", labelKey: "ops.nav.drivers" },
  { href: "/orders", labelKey: "ops.nav.orders" },
  { href: "/bookings", labelKey: "ops.nav.bookings" },
  { href: "/events", labelKey: "ops.nav.events" },
  { href: "/support", labelKey: "ops.nav.support" },
  { href: "/partners", labelKey: "ops.nav.partners" },
  { href: "/catalog", labelKey: "ops.nav.catalog" },
  { href: "/users", labelKey: "ops.nav.users" },
  { href: "/metrics", labelKey: "ops.nav.metrics" },
  { href: "/scenarios", labelKey: "ops.nav.scenarios" },
  { href: "/system", labelKey: "ops.nav.system" },
  { href: "/journal", labelKey: "ops.nav.journal" },
  { href: "/profile", labelKey: "ops.nav.profile" },
];
const NextLink: LinkComponent = (props) => <Link {...props} />;

export function Portal({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <OpsProvider
      storageKey="bp.admin"
      actorIds={ACTOR_IDS}
      simUrl={process.env.NEXT_PUBLIC_SIM_API_URL ?? null}
      apiUrl={process.env.NEXT_PUBLIC_API_URL || null}
      signIn={(p) => <OpsSignIn {...p} titleKey="ops.app.admin" actorIds={ACTOR_IDS} />}
    >
      <OpsShell titleKey="ops.app.admin" nav={NAV} pathname={pathname} linkAs={NextLink} ownRoles={OWN_ROLES}>
        {children}
      </OpsShell>
    </OpsProvider>
  );
}
