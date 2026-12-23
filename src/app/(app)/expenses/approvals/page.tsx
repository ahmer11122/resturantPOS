import type { Metadata } from "next";
import { ApprovalsScreen } from "@/components/expenses/approvals-screen";

export const metadata: Metadata = { title: "Expense approvals" };

export default function Page() {
  return <ApprovalsScreen />;
}
