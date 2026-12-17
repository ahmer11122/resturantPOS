"use client";

import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Banknote, Bike, CreditCard, ReceiptText, Smartphone, type LucideIcon } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { useDashboard } from "./dashboard-context";
import { bestSellers, branches, type PayMethod } from "@/lib/pos-data";
import { fmt, rs } from "@/lib/format";

const PAY_ICON: Record<PayMethod, LucideIcon> = { Cash: Banknote, Card: CreditCard, Wallet: Smartphone, Foodpanda: Bike };

export function PaymentMix() {
  const { payments, money } = useDashboard();
  const rows = payments.map((p) => ({ ...p, v: money(p.value) }));
  const total = rows.reduce((a, r) => a + r.v, 0);
  const cashShare = rows[0].v / total;
  const max = Math.max(...rows.map((r) => r.v));
  const R = 44;
  const C = 2 * Math.PI * R;

  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Payment mix</CardTitle>
        <CardDescription>Collected today</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center gap-5">
          <div className="relative size-[104px] shrink-0">
            <svg viewBox="0 0 104 104" className="size-full -rotate-90">
              <circle cx="52" cy="52" r={R} fill="none" strokeWidth="10" className="stroke-muted" />
              <motion.circle
                cx="52"
                cy="52"
                r={R}
                fill="none"
                strokeWidth="10"
                strokeLinecap="round"
                className="stroke-brand"
                strokeDasharray={C}
                initial={{ strokeDashoffset: C }}
                animate={{ strokeDashoffset: C * (1 - cashShare) }}
                transition={{ duration: 1, ease: [0.2, 0.7, 0.2, 1] }}
              />
            </svg>
            <div className="absolute inset-0 grid place-content-center text-center leading-tight">
              <span className="text-xl font-semibold tabular-nums">{Math.round(cashShare * 100)}%</span>
              <span className="text-[11px] text-muted-foreground">cash</span>
            </div>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Total taken</p>
            <p className="text-2xl font-semibold tracking-tight">
              <span className="mr-1 text-sm font-medium text-muted-foreground">Rs</span>
              <AnimatedNumber value={total} />
            </p>
            <p className="text-xs text-muted-foreground">{Math.round((1 - cashShare) * 100)}% card &amp; digital</p>
          </div>
        </div>
        <div className="space-y-3.5">
          {rows.map((r) => {
            const Icon = PAY_ICON[r.method];
            return (
              <div key={r.method}>
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Icon className="size-4" />
                    {r.label}
                  </span>
                  <span className="font-medium tabular-nums">{rs(r.v)}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                  <motion.div className="h-full rounded-full bg-foreground/80" initial={{ width: 0 }} animate={{ width: `${(r.v / max) * 100}%` }} transition={{ duration: 0.8 }} />
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export function BestSellers() {
  const { money, branch } = useDashboard();
  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Best sellers</CardTitle>
        <CardDescription>Last 7 days</CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" className="text-muted-foreground">
            Menu report <ArrowUpRight />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-1">
        {bestSellers.map((s, i) => (
          <div key={s.name} className="grid grid-cols-[16px_44px_1fr_auto] items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-muted/50">
            <span className="text-center text-xs font-semibold text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="grid size-11 place-items-center rounded-xl bg-muted text-xl" aria-hidden>
              {s.emoji}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{s.name}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {fmt(s.qty * branch.share)} {s.unit}
              </span>
            </span>
            <span className="text-sm font-semibold tabular-nums">{rs(money(s.revenue))}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

const codes = branches.filter((b) => b.code);

export function LatestBills() {
  const { feed, branch } = useDashboard();
  const tag = (b: { no: number; branch?: string }) =>
    (b.branch && codes.find((c) => c.id === b.branch)) || (branch.id === "all" ? codes[b.no % codes.length] : branch);

  return (
    <Card className="h-full rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Latest bills</CardTitle>
        <CardDescription className="flex items-center gap-2">
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-70" />
            <span className="relative inline-flex size-1.5 rounded-full bg-success" />
          </span>
          Updates as sales happen
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="sm" className="text-muted-foreground">
            All bills <ArrowUpRight />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-1">
        <AnimatePresence initial={false} mode="popLayout">
          {feed.slice(0, 5).map((b) => {
            const br = tag(b);
            return (
              <motion.div
                key={b.no}
                layout
                initial={{ opacity: 0, y: -10, backgroundColor: "var(--brand-soft)" }}
                animate={{ opacity: 1, y: 0, backgroundColor: "rgba(0,0,0,0)" }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5, backgroundColor: { duration: 1.6 } }}
                className="grid grid-cols-[40px_1fr_auto] items-center gap-3 rounded-2xl p-2"
              >
                <span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                  <ReceiptText className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium tabular-nums">
                    {br.code}-{String(b.no).padStart(6, "0")}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {b.time} · {b.cashier} · {b.where} · {br.name}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-sm font-semibold tabular-nums">{rs(b.amount)}</span>
                  <span className="text-[11px] text-muted-foreground">{b.pay}</span>
                </span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </CardContent>
    </Card>
  );
}
