import type { Metadata } from "next";
import { AdjustmentsScreen } from "@/components/stock/adjustments-screen";

export const metadata: Metadata = { title: "Stock Adjustments · Spice Route" };

export default function StockAdjustmentsPage() {
  return <AdjustmentsScreen />;
}
