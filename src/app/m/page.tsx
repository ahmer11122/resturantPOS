import type { Metadata, Viewport } from "next";
import { GuestApp } from "@/components/qr/guest-app";

export const metadata: Metadata = {
  title: "Menu · Spice Route",
  description: "See the menu and order from your table.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

/** The page a guest's QR scan opens: /m, or /m?t=T5 from a table's own card. Outside the POS login. */
export default function GuestMenuPage() {
  return (
    <div className="min-h-svh bg-[#f5f4f2] [color-scheme:light]">
      <GuestApp />
    </div>
  );
}
