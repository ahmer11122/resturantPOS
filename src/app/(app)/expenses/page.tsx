import { Suspense } from "react";
import type { Metadata } from "next";
import { ExpensesScreen } from "@/components/expenses/expenses-screen";

export const metadata: Metadata = { title: "Expenses · Spice Route" };

export default function ExpensesPage() {
  return (
    <Suspense>
      <ExpensesScreen />
    </Suspense>
  );
}
