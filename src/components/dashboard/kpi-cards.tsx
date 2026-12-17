"use client";

import { motion } from "motion/react";
import { HandCoins, ReceiptText, ShoppingBag, TrendingDown, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { useDashboard } from "./dashboard-context";
import { today } from "@/lib/pos-data";
import { useTables } from "@/components/tables/tables-store";
import { fmt, pctChange, rs } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Kpi {
  label: string;
  icon: LucideIcon;
  value: number;
  prefix?: string;
  delta?: number;
  note: string;
  bars: { label: string; value: number; display: string }[];
}

function MiniBars({ bars }: { bars: Kpi["bars"] }) {
  const max = Math.max(...bars.map((b) => b.value), 1);
  return (
    <div className="flex h-12 items-end gap-1.5">
      {bars.map((b, i) => (
        <Tooltip key={b.label + i}>
          <TooltipTrigger asChild>
            <motion.span
              initial={{ height: 0 }}
              animate={{ height: `${Math.max(10, (b.value / max) * 100)}%` }}
              transition={{ duration: 0.6, delay: 0.15 + i * 0.04, ease: [0.2, 0.7, 0.2, 1] }}
              className={cn(
                "flex-1 rounded-[5px] transition-colors",
                i === bars.length - 1 ? "bg-brand" : "bg-muted hover:bg-brand/30",
              )}
            />
          </TooltipTrigger>
          <TooltipContent>
            <span className="text-muted-foreground">{b.label}</span> · <b className="tabular-nums">{b.display}</b>
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

export function KpiCards() {
  const { money, count, sales, bills, history } = useDashboard();
  const { tables } = useTables();
  const last7 = history.slice(-7);
  const dayLabel = (d: Date, i: number) => (i === 6 ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }));

  const avg = money(sales) / Math.max(1, count(bills));
  const avgYesterday = money(today.yesterday) / Math.max(1, count(today.yesterdayBills));
  const open = tables.filter((t) => t.status === "occupied" || t.status === "billing");

  const kpis: Kpi[] = [
    {
      label: "Average bill",
      icon: ReceiptText,
      prefix: "Rs",
      value: avg,
      delta: pctChange(avg, avgYesterday),
      note: "vs yesterday",
      bars: last7.map((d, i) => {
        const v = money(d.sales) / Math.max(1, count(d.bills));
        return { label: dayLabel(d.date, i), value: v, display: rs(v) };
      }),
    },
    {
      label: "Gross profit",
      icon: Wallet,
      prefix: "Rs",
      value: money(sales) * today.grossMargin,
      delta: pctChange(sales, today.yesterday),
      note: `${Math.round(today.grossMargin * 100)}% margin`,
      bars: last7.map((d, i) => {
        const v = money(d.sales) * today.grossMargin;
        return { label: dayLabel(d.date, i), value: v, display: rs(v) };
      }),
    },
    {
      label: "Orders",
      icon: ShoppingBag,
      value: count(bills),
      delta: pctChange(bills, today.yesterdayBills),
      note: `${Math.round(today.covers * (money(1)))} guests`,
      bars: last7.map((d, i) => ({ label: dayLabel(d.date, i), value: count(d.bills), display: `${count(d.bills)} bills` })),
    },
    {
      label: "Open bills",
      icon: HandCoins,
      prefix: "Rs",
      value: money(open.reduce((a, t) => a + (t.bill ?? 0), 0)),
      note: `${open.length} tables yet to pay`,
      bars: open.map((t) => ({ label: `Table ${t.no}`, value: money(t.bill ?? 0), display: rs(money(t.bill ?? 0)) })),
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4">
      {kpis.map((k, i) => (
        <motion.div
          key={k.label}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.06 * (i + 1), ease: [0.2, 0.7, 0.2, 1] }}
        >
          <Card className="h-full gap-0 rounded-3xl p-4 shadow-none transition-shadow hover:shadow-[0_12px_30px_-18px_rgba(60,30,10,0.35)] sm:p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">{k.label}</p>
              <k.icon className="size-4 text-muted-foreground/70" />
            </div>
            <div className="mt-4">
              <MiniBars bars={k.bars} />
            </div>
            <p className="mt-4 truncate text-2xl font-semibold tracking-tight sm:text-[28px]">
              {k.prefix && <span className="mr-1 text-base font-medium text-muted-foreground">{k.prefix}</span>}
              <AnimatedNumber value={k.value} format={fmt} />
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {k.delta !== undefined && (
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 font-semibold tabular-nums",
                    k.delta >= 0 ? "text-success" : "text-destructive",
                  )}
                >
                  {k.delta >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                  {k.delta >= 0 ? "+" : ""}
                  {k.delta.toFixed(1)}%
                </span>
              )}
              <span className="truncate">{k.note}</span>
            </div>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}
