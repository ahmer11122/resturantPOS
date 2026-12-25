import type { Metadata } from "next";
import { AdjustmentsScreen } from "@/components/stock/adjustments-screen";

export const metadata: Metadata = { title: "Stock Adjustments" };

export default function StockAdjustmentsPage() {
  return <AdjustmentsScreen />;
}
