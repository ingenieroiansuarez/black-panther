"use client";

import { ACTOR } from "@bp/api-client";
import { OpsProvider, OpsShell, OpsSignIn, type LinkComponent, type NavItem } from "@bp/ops-web";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Module-level constants keep provider inputs referentially stable across renders.
const ACTOR_IDS: string[] = [ACTOR.bartender1, ACTOR.djCoastal];
const OWN_ROLES = ["PROFESSIONAL"] as const;
const NAV: NavItem[] = [
  { href: "/", labelKey: "ops.nav.bookings" },
  { href: "/calendar", labelKey: "ops.nav.calendar" },
  { href: "/services", labelKey: "ops.nav.services" },
  { href: "/events", labelKey: "ops.nav.events" },
  { href: "/notifications", labelKey: "ops.nav.notifications" },
  { href: "/team", labelKey: "ops.nav.team" },
  { href: "/profile", labelKey: "ops.nav.profile" },
];
const NextLink: LinkComponent = (props) => <Link {...props} />;

export function Portal({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <OpsProvider
      storageKey="bp.professionals"
      actorIds={ACTOR_IDS}
      simUrl={process.env.NEXT_PUBLIC_SIM_API_URL ?? null}
      apiUrl={process.env.NEXT_PUBLIC_API_URL || null}
      signIn={(p) => <OpsSignIn {...p} titleKey="ops.app.professionals" actorIds={ACTOR_IDS} />}
    >
      <OpsShell
        titleKey="ops.app.professionals"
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
