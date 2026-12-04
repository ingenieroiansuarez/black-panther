"use client";

import { ACTOR } from "@bp/api-client";
import { OpsProvider, OpsShell, OpsSignIn, type LinkComponent, type NavItem } from "@bp/ops-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Module-level constants keep provider inputs referentially stable across renders.
const ACTOR_IDS: string[] = [ACTOR.partnerHarbor, ACTOR.partnerGaslamp, ACTOR.partnerEventCo];
const OWN_ROLES = ["PARTNER_STAFF"] as const;
const NAV: NavItem[] = [
  { href: "/", labelKey: "ops.nav.orders" },
  { href: "/catalog", labelKey: "ops.nav.catalog" },
  { href: "/inventory", labelKey: "ops.nav.inventory" },
  { href: "/events", labelKey: "ops.nav.events" },
  { href: "/notifications", labelKey: "ops.nav.notifications" },
  { href: "/analytics", labelKey: "ops.nav.analytics" },
  { href: "/team", labelKey: "ops.nav.team" },
  { href: "/settings", labelKey: "ops.nav.settings" },
];
const NextLink: LinkComponent = (props) => <Link {...props} />;

export function Portal({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <OpsProvider
      storageKey="bp.partners"
      actorIds={ACTOR_IDS}
      simUrl={process.env.NEXT_PUBLIC_SIM_API_URL ?? null}
      apiUrl={process.env.NEXT_PUBLIC_API_URL || null}
      signIn={(p) => <OpsSignIn {...p} titleKey="ops.app.partners" actorIds={ACTOR_IDS} />}
    >
      <OpsShell
        titleKey="ops.app.partners"
        nav={NAV}
        pathname={pathname}
        linkAs={NextLink}
        ownRoles={OWN_ROLES}
      >
        {children}
      </OpsShell>
    </OpsProvider>
  );
}
