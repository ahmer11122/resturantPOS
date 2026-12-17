import type { Metadata } from "next";
import { TablesScreen } from "@/components/tables/tables-screen";

export const metadata: Metadata = { title: "Tables & floor · Spice Route" };

export default function TablesPage() {
  return <TablesScreen />;
}
