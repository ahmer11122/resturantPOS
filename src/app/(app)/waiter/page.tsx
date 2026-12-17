import type { Metadata } from "next";
import { WaiterScreen } from "@/components/waiter/waiter-screen";

export const metadata: Metadata = { title: "Waiter · Spice Route" };

export default function WaiterPage() {
  return <WaiterScreen />;
}
