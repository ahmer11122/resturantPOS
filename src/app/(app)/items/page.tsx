import type { Metadata } from "next";
import { ItemsScreen } from "@/components/items/items-screen";

export const metadata: Metadata = { title: "Menu · Spice Route" };

export default function ItemsPage() {
  return <ItemsScreen />;
}
