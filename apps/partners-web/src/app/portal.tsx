"use client";

import { ACTOR } from "@bp/api-client";
import { OpsProvider, OpsShell, type LinkComponent, type NavItem } from "@bp/ops-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Module-level constants keep provider inputs referentially stable across renders.
const ACTOR_IDS: string[] = [ACTOR.partnerHarbor, ACTOR.partnerGaslamp];
const OWN_ROLES = ["PARTNER_STAFF"] as const;
const NAV: NavItem[] = [
  { href: "/", labelKey: "ops.nav.orders" },
  { href: "/inventory", labelKey: "ops.nav.inventory" },
];
const NextLink: LinkComponent = (props) => <Link {...props} />;

export function Portal({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <OpsProvider
      storageKey="bp.partners"
      actorIds={ACTOR_IDS}
      simUrl={process.env.NEXT_PUBLIC_SIM_API_URL ?? null}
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
