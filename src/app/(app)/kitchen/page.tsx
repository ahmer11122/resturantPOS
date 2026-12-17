import type { Metadata } from "next";
import { KdsScreen } from "@/components/kitchen/kds-screen";

export const metadata: Metadata = { title: "Kitchen display · Spice Route" };

export default function KitchenPage() {
  return <KdsScreen />;
}
