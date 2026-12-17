import type { Metadata } from "next";
import { ReservationsScreen } from "@/components/reservations/reservations-screen";

export const metadata: Metadata = { title: "Reservations · Spice Route" };

export default function ReservationsPage() {
  return <ReservationsScreen />;
}
