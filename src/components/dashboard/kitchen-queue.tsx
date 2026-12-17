"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { AlarmClock, ArrowUpRight, Timer } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useKitchen } from "./kitchen-store";
import { mmss } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS = {
  new: { label: "New", badge: "bg-info/10 text-info", action: "Start" },
  preparing: { label: "Preparing", badge: "bg-warning/12 text-warning-foreground", action: "Mark ready" },
  ready: { label: "Ready", badge: "bg-success/10 text-success", action: "Served" },
} as const;

export function KitchenQueue() {
  const { tickets, lateTickets, advance } = useKitchen();

  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Kitchen queue</CardTitle>
        <CardDescription>
          {tickets.length} open tickets
          {lateTickets.length > 0 && <span className="font-medium text-destructive"> · {lateTickets.length} late</span>}
        </CardDescription>
        <CardAction>
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href="/kitchen">
              Open KDS <ArrowUpRight />
            </Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="relative min-h-[340px] flex-1">
        <div className="absolute inset-x-6 inset-y-0 flex flex-col gap-2.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
          <AnimatePresence initial={false}>
            {tickets.map((t) => {
              const s = STATUS[t.status];
              return (
                <motion.div
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 24, transition: { duration: 0.2 } }}
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className={cn(
                    "rounded-2xl border bg-background/60 p-3.5",
                    t.late && "border-destructive/30 bg-destructive/[0.04]",
                  )}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold">
                      {t.id} <span className="ml-1 font-normal text-muted-foreground">{t.source}</span>
                    </p>
                    <span className={cn("flex items-center gap-1 text-sm font-semibold tabular-nums", t.late && "text-destructive")}>
                      {t.late ? <AlarmClock className="size-3.5" /> : <Timer className="size-3.5 text-muted-foreground" />}
                      {mmss(t.elapsed)}
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {t.items.map((it, i) => (
                      <span key={i} className={cn("rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground", it.done && "line-through opacity-60")}>
                        <b className="font-semibold text-foreground">{it.qty}×</b> {it.name}
                      </span>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <Badge variant="secondary" className={cn("rounded-full border-0", t.late ? "bg-destructive/10 text-destructive" : s.badge)}>
                      {t.late ? `Late · ${s.label}` : s.label}
                    </Badge>
                    <Button size="sm" variant={t.status === "ready" ? "outline" : "default"} className="h-7 rounded-full px-3 text-xs" onClick={() => advance(t.id)}>
                      {s.action}
                    </Button>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
          {tickets.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Kitchen is clear. No open tickets.</p>}
        </div>
      </CardContent>
    </Card>
  );
}
