"use client";

import { PartnerOrderDetailView } from "@bp/ops-web";
import { useParams } from "next/navigation";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <PartnerOrderDetailView id={id} backHref="/orders" />;
}
