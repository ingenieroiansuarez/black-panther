"use client";

import { PartnerDetailView } from "@bp/ops-web";
import { useParams } from "next/navigation";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <PartnerDetailView id={id} />;
}
