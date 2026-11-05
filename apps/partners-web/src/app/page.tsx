"use client";

import { ORDER_STAGES, PartnerDashboard, PartnerOrdersView, type OrderStage } from "@bp/ops-web";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

function Home() {
  const stage = useSearchParams().get("stage");
  const initial = ORDER_STAGES.includes(stage as OrderStage) ? (stage as OrderStage) : "open";
  return (
    <>
      <PartnerDashboard />
      <PartnerOrdersView key={initial} initialStage={initial} />
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}
