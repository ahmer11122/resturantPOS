import type { Metadata } from "next";
import { SettingsScreen } from "@/components/settings/settings-screen";

export const metadata: Metadata = { title: "Settings · Spice Route" };

export default function SettingsPage() {
  return <SettingsScreen />;
}
