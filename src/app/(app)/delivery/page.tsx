import type { Metadata } from "next";
import { DeliveryScreen } from "@/components/delivery/delivery-screen";

export const metadata: Metadata = { title: "Delivery" };

export default function DeliveryPage() {
  return <DeliveryScreen />;
}
