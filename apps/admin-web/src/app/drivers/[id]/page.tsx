"use client";

import { DriverDetailView } from "@bp/ops-web";
import { useParams } from "next/navigation";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <DriverDetailView id={id} />;
}
