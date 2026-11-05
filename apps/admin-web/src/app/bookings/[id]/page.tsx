"use client";

import { BookingDetailView } from "@bp/ops-web";
import { useParams } from "next/navigation";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <BookingDetailView id={id} backHref="/bookings" />;
}
