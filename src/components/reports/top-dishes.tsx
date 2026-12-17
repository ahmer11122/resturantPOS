"use client";

import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { DISH_PHOTO } from "@/lib/dish-media";
import { addDays, collect, DISH_BY_ID, keyOf, total, type Range, type ReportFilter } from "@/lib/reports-data";
import { cn } from "@/lib/utils";
import { change } from "./report-format";

type Span = "today" | "week" | "month";
const SPANS: { id: Span; label: string; sub: string; days: number }[] = [
  { id: "today", label: "Today", sub: "Today", days: 1 },
  { id: "week", label: "Week", sub: "Last 7 days", days: 7 },
  { id: "month", label: "Month", sub: "Last 30 days", days: 30 },
];

interface Dish {
  id: string;
  name: string;
  qty: number;
  net: number;
  delta: number | null;
}

/** Plated mains: breads, drinks, sides and desserts sell by the dozen but are not "dishes" here. */
const MAINS = new Set(["curries", "bbq", "rice", "fastfood"]);

/** Ranks dishes by plates sold over a span, each with its change against the span just before it,
    read up to the same hour (today so far against yesterday up to this time). */
function rank(now: Date, filter: ReportFilter, days: number): Dish[] {
  const to = keyOf(now);
  const cur: Range = { from: addDays(to, -(days - 1)), to };
  const prev: Range = { from: addDays(cur.from, -days), to: addDays(cur.from, -1) };
  const a = total(collect(cur, filter, now)).items;
  const b = total(collect(prev, filter, new Date(now.getTime() - days * 86_400_000))).items;
  return [...a.entries()]
    .flatMap(([id, v]) => {
      const dish = DISH_BY_ID.get(id);
      return dish && !dish.deal && MAINS.has(dish.category) ? [{ id, name: dish.name, qty: Math.round(v.qty), net: v.net, delta: change(v.qty, b.get(id)?.qty) }] : [];
    })
    .sort((x, y) => y.qty - x.qty || y.net - x.net)
    .slice(0, 5);
}

const plates = (n: number) => n.toLocaleString("en-PK");
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString("en-PK")}`;

function Chip({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) return <span className="inline-flex h-[23px] items-center rounded-full bg-[#f5f3f1] px-2.5 text-[13px] font-semibold text-[#a8a29e] dark:bg-white/[0.06]">New</span>;
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex h-[23px] items-center gap-[5px] rounded-full px-2.5 text-[13px] font-semibold tabular-nums", up ? "bg-[#ecfaf0] text-[#15803d] dark:bg-[#22c55e]/15 dark:text-[#4ade80]" : "bg-[#fdeeee] text-[#dc2626] dark:bg-[#ef4444]/15 dark:text-[#f87171]")}>
      <Icon className="size-[13px]" strokeWidth={2.6} />
      {Math.abs(Math.round(value))}%
    </span>
  );
}

function Photo({ id, size, className }: { id: string; size: number; className?: string }) {
  const src = DISH_PHOTO[id];
  return (
    <span
      className={cn("block shrink-0 rounded-full bg-[#f4f1ee] bg-cover bg-center ring-[3px] ring-white shadow-[0_6px_14px_-6px_rgba(28,25,23,0.35)] dark:bg-white/[0.06] dark:ring-[#2a2522]", className)}
      style={{ width: size, height: size, ...(src ? { backgroundImage: `url(${src})` } : {}) }}
    />
  );
}

function Podium({ dish, place }: { dish: Dish; place: 1 | 2 | 3 }) {
  const first = place === 1;
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col items-center rounded-[20px] border px-3 text-center",
        first
          ? "h-[311px] border-[#fcd3b6] bg-[linear-gradient(180deg,#fff3ea_0%,#fffaf6_100%)] pt-[34px] dark:border-[#f26b2a]/35 dark:bg-none dark:bg-[#f26b2a]/[0.07]"
          : "mt-[46px] h-[265px] border-[#ece8e4] bg-[#f9f7f5] pt-[26px] dark:border-white/[0.08] dark:bg-white/[0.03]",
      )}
    >
      {first ? (
        <span className="absolute top-[11px] left-[12px] inline-flex h-[26px] items-center rounded-full bg-[#e8540f] px-[9px] text-[13px] font-bold text-white">1st</span>
      ) : (
        <span className="absolute top-[13px] left-[13px] grid size-[26px] place-items-center rounded-full border border-[#ece8e4] bg-white text-[13px] font-semibold text-[#44403c] dark:border-white/10 dark:bg-white/[0.06] dark:text-white/80">{place}</span>
      )}
      <Photo id={dish.id} size={first ? 100 : 76} />
      <p className={cn("w-full truncate text-[16px] font-semibold tracking-[-0.01em]", first ? "mt-[22px]" : "mt-[20px]")}>{dish.name}</p>
      <b className={cn("font-semibold tracking-[-0.03em] tabular-nums", first ? "mt-[14px] text-[36px] leading-[40px]" : "mt-[12px] text-[27px] leading-[34px]")}>{plates(dish.qty)}</b>
      <p className={cn("text-[13px] text-[#a8a29e]", first ? "mt-[14px]" : "mt-[12px]")}>{first ? `plates · ${rs(dish.net)}` : "plates"}</p>
      <span className="mt-[13px]">
        <Chip value={dish.delta} />
      </span>
    </div>
  );
}

/** Top dishes: a podium for the three most-ordered dishes, with 4th and 5th listed below. */
export function TopDishes({ now, filter, className }: { now: Date; filter: ReportFilter; className?: string }) {
  const [span, setSpan] = useState<Span>("today");
  const meta = SPANS.find((s) => s.id === span)!;
  // the figures follow the hour, not every clock tick
  const hourKey = `${keyOf(now)}T${now.getHours()}`;
  const list = useMemo(
    () => rank(now, filter, meta.days),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hourKey, filter, meta.days],
  );
  const [a, b, c, ...rest] = list;

  return (
    <section className={cn("min-w-0 rounded-[22px] border border-[#ece8e4] bg-white px-[15px] pt-[22px] pb-[15px] shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)] dark:border-white/[0.08] dark:bg-card dark:shadow-none print:break-inside-avoid", className)}>
      <div className="flex items-start justify-between gap-3 px-[1px]">
        <div>
          <h3 className="text-[17px] font-semibold tracking-[-0.015em]">Top dishes</h3>
          <p className="mt-[5px] text-[14px] text-[#78716c] dark:text-white/55">{meta.sub}</p>
        </div>
        <div className="flex rounded-full bg-[#f3f1ef] p-[4px] dark:bg-white/[0.06] print:hidden" role="tablist" aria-label="Period">
          {SPANS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={span === s.id}
              onClick={() => setSpan(s.id)}
              className={cn(
                "h-[30px] rounded-full px-[14px] text-[14px] font-semibold transition-colors",
                span === s.id ? "bg-white text-[#1c1917] shadow-[0_1px_3px_rgba(28,25,23,0.12)] dark:bg-white/[0.14] dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {a ? (
        <>
          <div className="mt-[28px] grid grid-cols-[minmax(0,160fr)_minmax(0,186fr)_minmax(0,160fr)] gap-[12px]">
            {b ? <Podium dish={b} place={2} /> : <span />}
            <Podium dish={a} place={1} />
            {c ? <Podium dish={c} place={3} /> : <span />}
          </div>
          {rest.length > 0 && (
            <ol className="mt-[12px]">
              {rest.map((d, i) => (
                <li key={d.id} className="flex h-[58px] items-center gap-[15px] pr-[8px] pl-[14px]">
                  <span className="w-[10px] shrink-0 text-[15px] font-semibold text-[#a8a29e] tabular-nums">{i + 4}</span>
                  <span className="size-[42px] shrink-0 rounded-[10px] bg-[#f4f1ee] bg-cover bg-center dark:bg-white/[0.06]" style={DISH_PHOTO[d.id] ? { backgroundImage: `url(${DISH_PHOTO[d.id]})` } : undefined} />
                  <p className="min-w-0 flex-1 truncate text-[16px] font-semibold tracking-[-0.01em]">{d.name}</p>
                  <Chip value={d.delta} />
                  <p className="w-[80px] shrink-0 text-right text-[14px] text-[#a8a29e]">
                    <b className="mr-[3px] text-[16px] font-semibold text-foreground tabular-nums">{plates(d.qty)}</b>sold
                  </p>
                </li>
              ))}
            </ol>
          )}
        </>
      ) : (
        <p className="py-16 text-center text-[13.5px] text-muted-foreground">No dishes sold {span === "today" ? "yet today" : "in these days"}.</p>
      )}
    </section>
  );
}
