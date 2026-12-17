"use client";

import { motion } from "motion/react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDashboard } from "./dashboard-context";
import { branches } from "@/lib/pos-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

export function BranchRanking() {
  const { sales, bills, branch: selected, setBranchId } = useDashboard();
  const rows = branches
    .filter((b) => b.id !== "all")
    .map((b) => ({ ...b, today: sales * b.share, bills: Math.round((bills * b.share) / b.avgMod) }))
    .sort((a, b) => b.today - a.today);
  const top = rows[0]?.today ?? 1;

  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Branches today</CardTitle>
        <CardDescription>Ranked by today&apos;s sales. Click one to focus it.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-1">
        {rows.map((b, i) => (
          <button
            key={b.id}
            onClick={() => setBranchId(selected.id === b.id ? "all" : b.id)}
            className={cn(
              "grid grid-cols-[32px_1fr] items-center gap-3 rounded-2xl p-2.5 text-left transition-colors hover:bg-muted/60",
              selected.id === b.id && "bg-brand-soft hover:bg-brand-soft",
            )}
          >
            <span
              className={cn(
                "grid size-8 place-items-center rounded-xl text-sm font-semibold tabular-nums",
                i === 0 ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="flex items-baseline justify-between gap-3 text-sm font-medium">
                <span className="truncate">{b.name}</span>
                <span className="tabular-nums">{rs(b.today)}</span>
              </span>
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
                <motion.span
                  className="block h-full rounded-full bg-brand"
                  initial={{ width: 0 }}
                  animate={{ width: `${(b.today / top) * 100}%` }}
                  transition={{ duration: 0.8, delay: 0.1 * i, ease: [0.2, 0.7, 0.2, 1] }}
                />
              </span>
              <span className="mt-1.5 block text-xs text-muted-foreground tabular-nums">
                {b.bills} bills · {rs(b.weekSales ?? 0)} this week
              </span>
            </span>
          </button>
        ))}
        <div className="mt-auto flex justify-between border-t border-dashed pt-4 text-sm text-muted-foreground">
          <span>Group total today</span>
          <span className="font-semibold text-foreground tabular-nums">{rs(sales)}</span>
        </div>
      </CardContent>
    </Card>
  );
}
