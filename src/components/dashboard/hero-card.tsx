"use client";

import dynamic from "next/dynamic";
import { motion, useReducedMotion } from "motion/react";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { useDashboard } from "./dashboard-context";
import { today } from "@/lib/pos-data";
import { pctChange, rs } from "@/lib/format";

const HeroScene = dynamic(() => import("./hero-scene"), { ssr: false });

export function HeroCard() {
  const { money, count, sales, bills, hourly, payments } = useDashboard();
  const reduce = useReducedMotion();
  const delta = pctChange(sales, today.yesterday);
  const up = delta >= 0;
  const cash = money(payments.find((p) => p.method === "Cash")?.value ?? 0);
  const digital = money(payments.filter((p) => p.method !== "Cash").reduce((a, p) => a + p.value, 0));
  const peakIdx = hourly.indexOf(Math.max(...hourly));

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.2, 0.7, 0.2, 1] }}
      className="relative isolate flex min-h-[340px] flex-col overflow-hidden rounded-3xl bg-hero p-6 text-white shadow-[0_30px_60px_-30px_rgba(60,20,5,0.7)] sm:p-7"
    >
      {/* Three.js dot wave */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[78%] opacity-90 [mask-image:linear-gradient(to_top,black_35%,transparent)]">
        {!reduce && <HeroScene />}
      </div>
      <div className="pointer-events-none absolute -top-24 -right-16 -z-10 size-72 rounded-full bg-brand/25 blur-3xl" />

      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-white/60">Today&apos;s sales</p>
          <p className="mt-2 text-[44px] leading-none font-semibold tracking-tight sm:text-5xl">
            <span className="mr-1.5 text-2xl font-medium text-white/50">Rs</span>
            <AnimatedNumber value={money(sales)} />
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
            up ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300"
          }`}
        >
          {up ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
          {up ? "+" : ""}
          {delta.toFixed(1)}%
        </span>
      </div>

      <p className="mt-3 text-sm text-white/55">
        vs {rs(money(today.yesterday))} yesterday · {count(bills)} bills · busiest at {today.hourLabels[peakIdx]}
      </p>

      <div className="mt-auto grid grid-cols-2 gap-2 pt-10 sm:grid-cols-3">
        {[
          ["Cash", cash],
          ["Digital", digital],
          ["Expenses", money(today.expenses)],
        ].map(([label, v], i) => (
          <div
            key={label as string}
            className={`rounded-2xl border border-white/10 bg-white/[0.06] px-3.5 py-3 backdrop-blur-md ${i === 2 ? "col-span-2 sm:col-span-1" : ""}`}
          >
            <p className="text-[11px] font-medium tracking-wider text-white/50 uppercase">{label}</p>
            <p className="mt-1 truncate text-[15px] font-semibold tabular-nums">{rs(v as number)}</p>
          </div>
        ))}
      </div>
    </motion.section>
  );
}
