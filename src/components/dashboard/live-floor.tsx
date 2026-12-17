"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { UserRound } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDashboard } from "./dashboard-context";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useTables } from "@/components/tables/tables-store";
import type { TableStatus } from "@/lib/pos-data";
import { compact } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS: Record<TableStatus, { label: string; dot: string; chip: string; bar: string }> = {
  available: { label: "Available", dot: "bg-success", chip: "bg-success/10 text-success", bar: "bg-success" },
  occupied: { label: "Occupied", dot: "bg-brand", chip: "bg-brand-soft text-brand", bar: "bg-brand" },
  billing: { label: "Billing", dot: "bg-warning", chip: "bg-warning/12 text-warning-foreground", bar: "bg-warning" },
  reserved: { label: "Reserved", dot: "bg-info", chip: "bg-info/10 text-info", bar: "bg-info" },
  cleaning: { label: "Cleaning", dot: "bg-muted-foreground/50", chip: "bg-muted text-muted-foreground", bar: "bg-muted-foreground/40" },
};

type Filter = "all" | TableStatus;

export function LiveFloor() {
  const { branch } = useDashboard();
  const [filter, setFilter] = useState<Filter>("all");
  const tables = useTables().tables.filter((t) => t.area === "main");
  const seated = tables.filter((t) => t.status === "occupied" || t.status === "billing").length;
  const counts = tables.reduce<Record<string, number>>((a, t) => ((a[t.status] = (a[t.status] ?? 0) + 1), a), {});
  const list = tables.filter((t) => filter === "all" || t.status === filter);

  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Live floor</CardTitle>
        <CardDescription>
          {branch.id === "all" ? "Gulberg" : branch.name} · Main hall ·{" "}
          <span className="font-medium text-foreground tabular-nums">
            {seated}/{tables.length}
          </span>{" "}
          seated
        </CardDescription>
        <CardAction className="flex items-center gap-3">
          <span className="hidden text-2xl font-semibold tracking-tight tabular-nums sm:block">{Math.round((seated / tables.length) * 100)}%</span>
          <Link href="/tables" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            Floor plan <ArrowUpRight className="size-3.5" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {(["all", ...Object.keys(STATUS)] as Filter[]).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn(
                "relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
                filter === f && "text-background hover:text-background",
              )}
            >
              {filter === f && (
                <motion.span layoutId="floor-filter" className="absolute inset-0 -z-0 rounded-full bg-foreground" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
              )}
              <span className="relative z-10 flex items-center gap-1.5">
                {f !== "all" && <span className={cn("size-1.5 rounded-full", STATUS[f].dot)} />}
                {f === "all" ? "All" : STATUS[f].label}
                <span className="opacity-60 tabular-nums">{f === "all" ? tables.length : (counts[f] ?? 0)}</span>
              </span>
            </button>
          ))}
        </div>

        <motion.div layout className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-2.5">
          <AnimatePresence mode="popLayout" initial={false}>
            {list.map((t) => {
              const s = STATUS[t.status];
              return (
                <motion.button
                  layout
                  key={t.no}
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  whileHover={{ y: -2 }}
                  className="group relative flex min-h-[108px] flex-col gap-2 overflow-hidden rounded-2xl border bg-background/60 p-3 text-left transition-shadow hover:shadow-[0_10px_24px_-16px_rgba(60,30,10,0.4)]"
                >
                  <span className={cn("absolute inset-x-3 top-0 h-0.5 rounded-b-full", s.bar)} />
                  <span className="flex items-center justify-between">
                    <span className="text-base font-semibold tracking-tight">{t.no}</span>
                    <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
                      <UserRound className="size-3" />
                      {t.seats}
                    </span>
                  </span>
                  <span className={cn("self-start rounded-full px-2 py-0.5 text-[11px] font-medium", s.chip)}>{s.label}</span>
                  <span className="mt-auto flex items-center justify-between gap-1 text-xs text-muted-foreground tabular-nums">
                    {t.status === "occupied" || t.status === "billing" ? (
                      <>
                        <span className="whitespace-nowrap">
                          {t.guests} pax · {t.mins}m
                        </span>
                        <span className="font-semibold text-foreground">{compact(t.bill ?? 0)}</span>
                      </>
                    ) : t.status === "reserved" ? (
                      <>
                        <span>Arrives</span>
                        <span className="font-semibold text-foreground">{t.reservation?.at}</span>
                      </>
                    ) : (
                      <span>{t.status === "cleaning" ? "Being reset" : "Ready to seat"}</span>
                    )}
                  </span>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </motion.div>
      </CardContent>
    </Card>
  );
}
