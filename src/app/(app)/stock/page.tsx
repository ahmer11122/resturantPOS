import type { Metadata } from "next";
import { StockScreen } from "@/components/stock/stock-screen";

export const metadata: Metadata = { title: "Stock · Spice Route" };

export default function StockPage() {
  return <StockScreen />;
}
