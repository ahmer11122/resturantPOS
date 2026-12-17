import type { Metadata } from "next";
import { TerminalScreen } from "@/components/terminal/terminal-screen";

export const metadata: Metadata = { title: "Order · Spice Route" };

export default function PosPage() {
  return <TerminalScreen />;
}
