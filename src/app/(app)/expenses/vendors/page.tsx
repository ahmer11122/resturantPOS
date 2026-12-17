import { Suspense } from "react";
import type { Metadata } from "next";
import { ExpenseBreakdown } from "@/components/expenses/expense-breakdown";

export const metadata: Metadata = { title: "Top vendors · Spice Route" };

export default function Page() {
  return (
    <Suspense>
      <ExpenseBreakdown kind="vendors" />
    </Suspense>
  );
}
