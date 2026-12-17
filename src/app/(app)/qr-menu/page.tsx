import type { Metadata } from "next";
import { QrMenuScreen } from "@/components/qr/qr-menu-screen";

export const metadata: Metadata = { title: "QR menu · Spice Route" };

export default function QrMenuPage() {
  return <QrMenuScreen />;
}
