import type { Metadata } from "next";
import { StaffScreen } from "@/components/staff/staff-screen";

export const metadata: Metadata = { title: "Staff · Spice Route" };

export default function StaffPage() {
  return <StaffScreen />;
}
