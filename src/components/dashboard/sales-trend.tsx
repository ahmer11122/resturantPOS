"use client";

import { useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useDashboard } from "./dashboard-context";
import { compact, rs } from "@/lib/format";

const config = {
  sales: { label: "Net sales", color: "var(--brand)" },
} satisfies ChartConfig;

const RANGES = ["7", "14", "30"] as const;

export function SalesTrend() {
  const { history, money, count } = useDashboard();
  const [days, setDays] = useState<(typeof RANGES)[number]>("14");

  const rows = history.slice(-Number(days)).map((d, i, arr) => ({
    day: d.date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
    full: d.date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }) + (i === arr.length - 1 ? " · so far" : ""),
    sales: Math.round(money(d.sales)),
    bills: count(d.bills),
  }));
  const total = rows.reduce((a, r) => a + r.sales, 0);

  return (
    <Card className="rounded-3xl shadow-none">
      <CardHeader>
        <CardTitle className="text-base">Sales trend</CardTitle>
        <CardDescription>
          <span className="font-medium text-foreground tabular-nums">{rs(total)}</span> in the last {days} days · avg{" "}
          <span className="tabular-nums">{rs(total / Math.max(1, rows.length))}</span> a day
        </CardDescription>
        <CardAction>
          <ToggleGroup
            type="single"
            value={days}
            onValueChange={(v) => v && setDays(v as (typeof RANGES)[number])}
            variant="outline"
            size="sm"
          >
            {RANGES.map((r) => (
              <ToggleGroupItem key={r} value={r} className="px-3 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
                {r}D
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2 sm:px-4">
        <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
          <AreaChart data={rows} margin={{ left: 4, right: 12, top: 8 }}>
            <defs>
              <linearGradient id="fillSales" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-sales)" stopOpacity={0.22} />
                <stop offset="100%" stopColor="var(--color-sales)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 4" />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={10} minTickGap={28} />
            <YAxis tickLine={false} axisLine={false} width={72} tickFormatter={(v: number) => `Rs ${compact(v)}`} tickCount={5} />
            <ChartTooltip
              cursor={{ stroke: "var(--color-sales)", strokeOpacity: 0.35, strokeWidth: 1.5 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload as (typeof rows)[number];
                return (
                  <div className="rounded-xl border bg-popover px-3 py-2 text-xs shadow-lg">
                    <p className="text-muted-foreground">{r.full}</p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums">{rs(r.sales)}</p>
                    <p className="text-brand tabular-nums">{r.bills} bills</p>
                  </div>
                );
              }}
            />
            <Area
              dataKey="sales"
              type="monotone"
              stroke="var(--color-sales)"
              strokeWidth={2}
              fill="url(#fillSales)"
              activeDot={{ r: 5, strokeWidth: 3, stroke: "var(--card)" }}
              animationDuration={700}
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
