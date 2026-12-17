import type { Metadata } from "next";
import { BillsScreen } from "@/components/bills/bills-screen";

export const metadata: Metadata = { title: "Bills · Spice Route" };

export default function BillsPage() {
  return <BillsScreen />;
}
