"use client";

import { motion } from "motion/react";
import { Armchair, Users } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useDashboard } from "./dashboard-context";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { lowStock, staff } from "@/lib/pos-data";
import { useReservations } from "@/components/reservations/reservations-store";
import { fmtMin, isActive } from "@/lib/reservations-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

export function LowStock() {
  return (
    <Card className="h-full shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Low stock</CardTitle>
        <CardDescription>{lowStock.length} items at or below reorder level</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {lowStock.map((s, i) => {
          const critical = s.have <= s.reorder * 0.5;
          return (
            <div key={s.name}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {s.have} {s.unit} left · reorder at {s.reorder}
                  </p>
                </div>
                <Badge
                  variant="secondary"
                  className={cn("rounded-full border-0", critical ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground")}
                >
                  {critical ? "Critical" : "Low"}
                </Badge>
              </div>
              <div className="relative mt-2 h-1.5 rounded-full bg-muted">
                <motion.div
                  className={cn("h-full rounded-full", critical ? "bg-destructive" : "bg-warning")}
                  initial={{ width: 0 }}
                  animate={{ width: `${(s.have / s.max) * 100}%` }}
                  transition={{ duration: 0.8, delay: 0.05 * i }}
                />
                <span className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-foreground/40" style={{ left: `${(s.reorder / s.max) * 100}%` }} title="Reorder level" />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

export function Reservations() {
  const upcoming = useReservations()
    .bookings.filter((b) => b.day === 0 && isActive(b) && b.status !== "arrived")
    .sort((a, b) => a.start - b.start)
    .slice(0, 4);
  return (
    <Card className="h-full shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Reservations</CardTitle>
        <CardDescription>Still to arrive today</CardDescription>
        <CardAction>
          <Link href="/reservations" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            Book <ArrowUpRight className="size-3.5" />
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="divide-y divide-dashed">
        {upcoming.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No more bookings today.</p>}
        {upcoming.map((r) => (
          <div key={r.id} className="flex items-center gap-3.5 py-3 first:pt-0 last:pb-0">
            <div className="w-14 shrink-0 rounded-xl bg-muted py-1.5 text-center leading-tight">
              <p className="text-sm font-semibold tabular-nums">{fmtMin(r.start).split(" ")[0]}</p>
              <p className="text-[10px] font-medium tracking-wider text-muted-foreground">{fmtMin(r.start).split(" ")[1]}</p>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{r.name}</p>
              <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <Users className="size-3" />
                {r.guests}
                <Armchair className="ml-1 size-3" />
                {r.table}
                {r.note && <span className="truncate">· {r.note}</span>}
              </p>
            </div>
            <Badge
              variant="secondary"
              className={cn("rounded-full border-0", r.status === "confirmed" ? "bg-success/10 text-success" : r.deposit && !r.deposit.paid ? "bg-warning/15 text-warning-foreground" : "bg-info/10 text-info")}
            >
              {r.status === "confirmed" ? "Confirmed" : r.deposit && !r.deposit.paid ? "Deposit" : "Booked"}
            </Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function StaffOnShift() {
  const { money, count } = useDashboard();
  return (
    <Card className="h-full shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Staff on shift</CardTitle>
        <CardDescription>Sales handled today</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        {staff.map((s) => (
          <div key={s.name} className="flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-muted/50">
            <span className="relative">
              <Avatar className="size-9">
                <AvatarFallback className="bg-muted text-xs font-semibold">{s.initials}</AvatarFallback>
              </Avatar>
              <span
                className={cn("absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-card", s.onFloor ? "bg-success" : "bg-muted-foreground/50")}
                title={s.onFloor ? "On floor" : "On break"}
              />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{s.name}</p>
              <p className="truncate text-xs text-muted-foreground">{s.role}</p>
            </div>
            <div className="text-right">
              <p className="text-sm font-semibold tabular-nums">{rs(money(s.sales))}</p>
              <p className="text-xs text-muted-foreground tabular-nums">{count(s.orders)} orders</p>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
