"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Clock3, Store, House, TrendingUp } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { ILLUSTRATION, monthlyOrders, weeklyOrders } from "@/lib/overview-data";
import { mmss, pctChange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TrackingStreets } from "./street-map";

export const CARD = "rounded-[22px] bg-white ring-1 ring-[#ececf0] dark:bg-card dark:ring-white/[0.06]";

function Illustration({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small CDN illustration
    <img src={src} alt="" aria-hidden onError={() => setFailed(true)} className={cn("pointer-events-none object-contain drop-shadow-[0_14px_16px_rgba(242,107,42,0.25)] select-none", className)} />
  );
}

function StatCard({ value, label, change, img, delay }: { value: number; label: string; change: number; img: string; delay: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.35 }}
      className={cn(CARD, "@container relative flex h-[132px] items-stretch overflow-hidden p-5")}
    >
      <div className="relative z-10 flex flex-col">
        <span className="text-[38px] leading-none font-semibold tracking-tight tabular-nums">{String(value).padStart(2, "0")}</span>
        <span className="mt-1.5 text-[14px] text-[#52525b] dark:text-white/65">{label}</span>
        <span className={cn("mt-auto text-[12.5px] font-semibold tabular-nums", change >= 0 ? "text-[#16a34a]" : "text-[#dc2626] dark:text-[#f87171]")}>
          {change >= 0 ? "+" : ""}
          {change.toFixed(1)}%
        </span>
      </div>
      <motion.div whileHover={{ rotate: -4, scale: 1.05 }} className="absolute top-1/2 right-3 -translate-y-1/2">
        <Illustration src={img} className="size-[60px] @[240px]:size-[92px] @[300px]:size-[108px]" />
      </motion.div>
      <span className="absolute -right-10 -bottom-12 size-40 rounded-full bg-[radial-gradient(circle,rgba(255,154,92,0.18),transparent_65%)]" />
    </motion.div>
  );
}

export function StatCards() {
  const { tickets, served } = useKitchen();
  const preparing = tickets.filter((t) => t.status !== "ready").length;
  const outForDelivery = 10 + tickets.filter((t) => t.type === "delivery").length;
  const delivered = 26 + served.length;
  return (
    <>
      <StatCard value={preparing} label="Preparing" change={10.5} img={ILLUSTRATION.preparing} delay={0} />
      <StatCard value={outForDelivery} label="Out for Delivery" change={8.2} img={ILLUSTRATION.delivery} delay={0.05} />
      <StatCard value={delivered} label="Delivered" change={28.1} img={ILLUSTRATION.delivered} delay={0.1} />
    </>
  );
}

/* ---------------------------------------------------------------- delivery tracking */

export const ROUTE: [number, number][] = [
  [52, 214],
  [236, 214],
  [236, 132],
  [500, 132],
  [500, 62],
];
export const TRIP_SEC = 600;
export const START_AT = 0.32; // the rider is already a third of the way when the screen opens

const segLen = (a: [number, number], b: [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const ROUTE_LEN = ROUTE.slice(1).reduce((sum, p, i) => sum + segLen(ROUTE[i], p), 0);

/** The point `t` (0–1) of the way along the route, and the route up to it. */
export function along(t: number) {
  let left = t * ROUTE_LEN;
  const done: [number, number][] = [ROUTE[0]];
  for (let i = 1; i < ROUTE.length; i++) {
    const a = ROUTE[i - 1];
    const b = ROUTE[i];
    const l = segLen(a, b);
    if (left <= l) {
      const k = left / l;
      const p: [number, number] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      done.push(p);
      return { point: p, done, heading: b[0] < a[0] ? -1 : 1 };
    }
    left -= l;
    done.push(b);
  }
  return { point: ROUTE[ROUTE.length - 1], done, heading: 1 };
}

export const toPath = (pts: [number, number][]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");

export function DeliveryTracking() {
  const { now } = useKitchen();
  const left = TRIP_SEC - (now % TRIP_SEC);
  const progress = START_AT + (1 - START_AT) * (1 - left / TRIP_SEC);
  const { point, done, heading } = along(progress);
  const [sx, sy] = ROUTE[0];
  const [ex, ey] = ROUTE[ROUTE.length - 1];

  return (
    <div className={cn(CARD, "flex min-h-[280px] flex-col p-4")}>
      <div className="flex flex-wrap items-center gap-2 px-1 pb-3">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#ef4444] opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-[#ef4444]" />
        </span>
        <h2 className="text-[15px] font-semibold">Delivery Tracking</h2>
        <span className="ml-auto flex items-center gap-1.5 rounded-full border border-[#fde0cc] bg-[#fff6f0] px-3 py-1.5 text-[12px] text-[#71717a] dark:border-[#f26b2a]/25 dark:bg-[#f26b2a]/10 dark:text-white/60">
          <Clock3 className="size-3.5 text-[#f26b2a]" />
          Estimated Time : <span className="font-semibold text-[#f26b2a] tabular-nums">{mmss(left)} mins</span>
        </span>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-2xl">
        <svg viewBox="0 0 640 260" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" role="img" aria-label={`Rider on the way, about ${Math.ceil(left / 60)} minutes away`}>
          <defs>
            <linearGradient id="route-done" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#4f46e5" />
              <stop offset="1" stopColor="#f26b2a" />
            </linearGradient>
          </defs>
          <TrackingStreets />
          {/* remaining leg */}
          <path d={toPath(ROUTE)} fill="none" stroke="#f26b2a" strokeOpacity="0.55" strokeWidth="3.5" strokeDasharray="2 7" strokeLinecap="round" strokeLinejoin="round" />
          {/* travelled leg */}
          <path d={toPath(done)} fill="none" stroke="url(#route-done)" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />

          {/* restaurant */}
          <g transform={`translate(${sx} ${sy})`}>
            <circle r="13" className="fill-white dark:fill-[#2c2622]" />
            <circle r="9.5" fill="#4f46e5" />
            <Store x="-5.5" y="-5.5" width="11" height="11" color="white" strokeWidth={2.4} />
          </g>
          {/* customer */}
          <g transform={`translate(${ex} ${ey})`}>
            <circle r="18" fill="#f26b2a" opacity="0.15">
              <animate attributeName="r" values="12;22;12" dur="2.4s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.3;0;0.3" dur="2.4s" repeatCount="indefinite" />
            </circle>
            <circle r="13" className="fill-white dark:fill-[#2c2622]" />
            <circle r="9.5" fill="#f26b2a" />
            <House x="-5.5" y="-5.5" width="11" height="11" color="white" strokeWidth={2.4} />
          </g>
          {/* rider */}
          <g key={Math.floor(now / TRIP_SEC)} style={{ transform: `translate(${point[0].toFixed(1)}px, ${point[1].toFixed(1)}px)`, transition: "transform 1s linear" }}>
            <ellipse cx="0" cy="14" rx="14" ry="3.5" fill="black" opacity="0.12" />
            <image href={ILLUSTRATION.scooter} x="-19" y="-24" width="38" height="38" transform={heading < 0 ? "scale(-1 1)" : undefined} />
          </g>
        </svg>

        <div className="absolute right-3 bottom-3 flex items-center gap-2.5 rounded-2xl bg-white/95 py-2 pr-4 pl-2 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.25)] backdrop-blur dark:bg-[#211b18]/95">
          <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-[#ffb489] to-[#f26b2a] text-[11px] font-semibold text-white">BA</span>
          <span className="leading-tight">
            <span className="block text-[12.5px] font-semibold">Bilal Ahmed · #1051</span>
            <span className="text-[11px] text-muted-foreground">Foodpanda · Gulberg III</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- order trends */

type Range = "Monthly" | "Weekly";

export function OrderTrends() {
  const [range, setRange] = useState<Range>("Monthly");
  const data = range === "Monthly" ? monthlyOrders : weeklyOrders;
  const best = data.reduce((b, d, i) => (d.orders > data[b].orders ? i : b), 0);
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked ?? (range === "Monthly" ? 6 : best);
  const max = Math.max(...data.map((d) => d.orders)) * 1.12;
  const avg = data.reduce((s, d) => s + d.orders, 0) / data.length;
  const last = data[data.length - 1].orders;
  const prev = data[data.length - 2].orders;
  const change = pctChange(last, prev);

  return (
    <div className={cn(CARD, "flex min-h-[280px] flex-col p-4")}>
      <div className="flex flex-wrap items-start justify-between gap-2 px-1">
        <div>
          <h2 className="text-[15px] font-semibold">Order Trends</h2>
          <p className={cn("mt-1 flex items-center gap-1 text-[12px] font-medium whitespace-nowrap", change >= 0 ? "text-[#16a34a]" : "text-[#dc2626] dark:text-[#f87171]")}>
            <TrendingUp className="size-3.5" />
            {change >= 0 ? "+" : ""}
            {change.toFixed(1)}% <span className="font-normal text-muted-foreground">this {range === "Monthly" ? "month" : "week"}</span>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="flex h-8 items-center gap-1.5 rounded-full border border-[#e7e7eb] px-3 text-[12px] font-medium hover:bg-[#f6f6f8] dark:border-white/10 dark:hover:bg-white/[0.06]">
              {range} <ChevronDown className="size-3.5 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="rounded-xl">
            {(["Monthly", "Weekly"] as Range[]).map((r) => (
              <DropdownMenuItem
                key={r}
                onSelect={() => {
                  setRange(r);
                  setPicked(null);
                }}
                className="rounded-lg"
              >
                {r}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="@container mt-3 flex min-h-[170px] flex-1 gap-1.5 px-1 sm:gap-2" onMouseLeave={() => setPicked(null)}>
        {data.map((d, i) => {
          const on = i === sel;
          const high = d.orders >= avg;
          return (
            <button
              key={`${range}-${d.label}`}
              type="button"
              onMouseEnter={() => setPicked(i)}
              onFocus={() => setPicked(i)}
              aria-label={`${d.full}: ${d.orders} orders`}
              className="group relative flex min-w-0 flex-1 flex-col items-center gap-1.5 outline-none"
            >
              <div className="relative flex w-full flex-1 items-end">
                <AnimatePresence>
                  {on && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15 }}
                      style={{ bottom: `calc(${(d.orders / max) * 100}% + 8px)` }}
                      className="absolute left-1/2 z-10 -translate-x-1/2 rounded-lg bg-white px-2 py-1 text-center whitespace-nowrap shadow-[0_6px_18px_-6px_rgba(0,0,0,0.25)] ring-1 ring-[#ececf0] dark:bg-[#2a221e] dark:ring-white/10"
                    >
                      <span className="block text-[10px] text-muted-foreground">{d.label}</span>
                      <span className="text-[11.5px] font-semibold text-[#f26b2a] tabular-nums">{d.orders} Orders</span>
                    </motion.div>
                  )}
                </AnimatePresence>
                <motion.span
                  initial={{ height: 0 }}
                  animate={{ height: `${(d.orders / max) * 100}%` }}
                  transition={{ delay: i * 0.03, duration: 0.5, ease: "easeOut" }}
                  className={cn(
                    "w-full rounded-[7px] transition-[filter,background]",
                    on
                      ? "bg-gradient-to-t from-[#ea580c] to-[#fb8a4c] shadow-[0_8px_16px_-8px_#f26b2a] dark:bg-none dark:bg-[#e8601f] dark:shadow-none"
                      : high
                        ? "bg-gradient-to-t from-[#fb8a4c] to-[#fdc29a] group-hover:brightness-95 dark:bg-none dark:bg-[#f26b2a]/35"
                        : "bg-[#ececf0] group-hover:bg-[#e2e2e8] dark:bg-white/[0.08]",
                  )}
                />
              </div>
              <span className={cn("text-[10.5px]", on ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {/* narrow cards show just the first letter so the labels never collide */}
                <span className="@[380px]:hidden">{d.label[0]}</span>
                <span className="hidden @[380px]:inline">{d.label}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
