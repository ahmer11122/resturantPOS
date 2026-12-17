"use client";

import { useSyncExternalStore } from "react";
import { ComingUp } from "@/components/expenses/expense-side";
import { useExpenses } from "@/components/expenses/expenses-store";

const noop = () => () => {};
let loadedAt = 0;
const clientNow = () => (loadedAt ||= Date.now());

/** The next six bills due, shown on the dashboard under Top expenses (read only). */
export function DashboardUpcoming() {
  const { bills } = useExpenses();
  const now = useSyncExternalStore(noop, clientNow, () => null);
  if (now === null) return null;
  return <ComingUp bills={bills.slice(0, 6)} className="h-full" now={now} />;
}
