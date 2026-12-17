import { Suspense } from "react";
import type { Metadata } from "next";
import { ExpensesScreen } from "@/components/expenses/expenses-screen";

export const metadata: Metadata = { title: "All expenses · Spice Route" };

export default function AllExpensesPage() {
  return (
    <Suspense>
      <ExpensesScreen mode="all" />
    </Suspense>
  );
}
