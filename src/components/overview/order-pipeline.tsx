"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { Check, ChefHat, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, HandPlatter, MapPin, Minus, Timer, TrendingUp, X } from "lucide-react";
import { useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import { getSettings } from "@/lib/settings";

/** Settings › Kitchen: target and warning minutes. */
const lateAfter = () => getSettings().kdsTarget * 60;
const warnAfter = () => Math.min(getSettings().kdsWarn, getSettings().kdsTarget) * 60;
import { useMenu } from "@/components/menu/menu-store";
import { DEMO_CUSTOMERS, DELIVERED_BEFORE, ROAD_BEFORE, STATION_CAPACITY, onTheRoad } from "@/lib/overview-data";
import { type KitchenItem, type ServiceType, type Station } from "@/lib/pos-data";
import { mmss, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerOf, priced } from "./recent-orders";
import { PAPER, RAIL, clock, useOpenedAt } from "@/components/kitchen/kot-paper";

/** The card look for this dashboard: white, hairline border, no heavy shadow. */
export const PANEL = "rounded-[20px] border border-[#ebe7e3] bg-white dark:border-white/[0.07] dark:bg-card";

/** New orders should be accepted, and ready ones picked up, within this long. */
const ACCEPT_SEC = 5 * 60;
const PICKUP_SEC = 5 * 60;

export type Stage = "new" | "preparing" | "ready" | "out" | "delivered";
export type Focus = Exclude<Stage, "delivered"> | "late" | null;

const STAGE: Record<Stage, { label: string; dot: string; pill: string }> = {
  new: { label: "New", dot: "bg-[#ea580c]", pill: "bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]" },
  preparing: { label: "Preparing", dot: "bg-[#d97706]", pill: "bg-[#fffbeb] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fcd34d]" },
  ready: { label: "Ready", dot: "bg-[#16a34a]", pill: "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400" },
  out: { label: "Out for delivery", dot: "bg-[#4f46e5]", pill: "bg-[#eef2ff] text-[#4338ca] dark:bg-[#4f46e5]/20 dark:text-[#a5b4fc]" },
  delivered: { label: "Delivered", dot: "bg-[#a8a29e]", pill: "bg-[#f5f5f4] text-[#57534e] dark:bg-white/10 dark:text-white/60" },
};

const BAR: Record<Stage, string> = { new: "#ea580c", preparing: "#d97706", ready: "#16a34a", out: "#4f46e5", delivered: "#d6d3d1" };

const pad = (n: number) => String(n).padStart(2, "0");
const mins = (sec: number) => `${Math.max(1, Math.round(sec / 60))} min`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Late: not accepted in time, cooking past the kitchen's limit, or left waiting at the pass. */
const isLate = (t: LiveTicket) => (t.status === "new" ? t.elapsed > ACCEPT_SEC : t.status === "ready" ? t.waitingSec > PICKUP_SEC : t.elapsed > lateAfter());

/** Everything the pipeline and the board read: live kitchen tickets plus riders on the road. */
export function useOrderFlow() {
  const { tickets, served, now, avgPrepSec } = useKitchen();
  return useMemo(() => {
    const by = (s: LiveTicket["status"]) => tickets.filter((t) => t.status === s);
    const fresh = by("new");
    const cooking = by("preparing");
    const ready = by("ready");
    // riders loop their trip in the demo, so the board, the map and the ETA always agree
    const road = onTheRoad.map((r) => ({ ...r, leftSec: r.etaSec - (now % r.etaSec) }));
    const late = tickets.filter(isLate);
    const out = ROAD_BEFORE + road.length;
    const delivered = DELIVERED_BEFORE + served.length;
    return {
      fresh,
      cooking,
      ready,
      road,
      late,
      counts: { new: fresh.length, preparing: cooking.length, ready: ready.length, out, delivered } as Record<Stage, number>,
      open: fresh.length + cooking.length + ready.length + out,
      avgPrepSec,
      avgEtaSec: avg(road.map((r) => r.leftSec)) || 18 * 60,
    };
  }, [tickets, served, now, avgPrepSec]);
}

/* ---------------------------------------------------------------- pipeline */

export function OrderPipeline({ focus, onFocus }: { focus: Focus; onFocus: (f: Focus) => void }) {
  const f = useOrderFlow();
  const total = f.open + f.counts.delivered;
  const lateIn = (s: Stage) => f.late.filter((t) => t.status === s).length;

  const meta: Record<Stage, ReactNode> = {
    new: f.fresh.length ? (
      <>
        Waiting <em>{mins(avg(f.fresh.map((t) => t.elapsed)))}</em> avg
        {lateIn("new") > 0 && <Late n={lateIn("new")} />}
      </>
    ) : (
      "Nothing waiting"
    ),
    preparing: (
      <>
        <em>{mins(f.avgPrepSec)}</em> avg
        {lateIn("preparing") > 0 && <Late n={lateIn("preparing")} />}
      </>
    ),
    ready: f.ready.length ? (
      <>
        Waiting <em>{mins(avg(f.ready.map((t) => t.waitingSec)))}</em>
        {lateIn("ready") > 0 && <Late n={lateIn("ready")} />}
      </>
    ) : (
      "Pass is clear"
    ),
    out: (
      <>
        ETA <em>{mins(f.avgEtaSec)}</em> avg
      </>
    ),
    delivered: (
      <>
        <em>98%</em> on time
      </>
    ),
  };

  const stages: Stage[] = ["new", "preparing", "ready", "out", "delivered"];

  return (
    <section className={cn(PANEL, "px-5 pt-[18px] pb-5")} aria-label="Order pipeline">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Order pipeline</h2>
        <span className="flex items-center gap-1.5 rounded-full bg-[#ecfdf3] py-[3px] pr-2.5 pl-2 text-[12px] font-semibold text-[#15803d] dark:bg-green-500/15 dark:text-green-400">
          <span className="size-1.5 rounded-full bg-[#16a34a]" /> Live
        </span>
        <span className="text-[12.5px] text-[#78716c] dark:text-white/55">
          {total} orders today · {f.open} still open
        </span>
        {f.late.length > 0 && (
          <button
            type="button"
            onClick={() => onFocus(focus === "late" ? null : "late")}
            aria-pressed={focus === "late"}
            className={cn(
              "ml-auto flex h-[30px] items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold transition-colors",
              focus === "late" ? "bg-[#b91c1c] text-white" : "bg-[#fef2f2] text-[#b91c1c] hover:bg-[#fee2e2] dark:bg-red-500/15 dark:text-red-400",
            )}
          >
            <Timer className="size-[15px]" />
            {f.late.length} running late
          </button>
        )}
      </div>

      <div className="mt-[18px] grid grid-cols-2 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
        {stages.map((s, i) => {
          const can = s !== "delivered";
          const on = focus === s;
          return (
            <button
              key={s}
              type="button"
              disabled={!can}
              onClick={() => onFocus(on ? null : (s as Focus))}
              aria-pressed={can ? on : undefined}
              className={cn(
                "group relative px-[18px] text-left lg:border-l lg:border-[#ebe7e3] lg:first:border-l-0 lg:first:pl-0 dark:lg:border-white/[0.07]",
                "disabled:cursor-default",
              )}
            >
              <span className="flex items-center gap-[7px] text-[12.5px] font-semibold text-[#78716c] dark:text-white/55">
                <span className={cn("size-2 rounded-[3px]", STAGE[s].dot)} />
                {STAGE[s].label}
              </span>
              <span
                className={cn(
                  "mt-2 mb-1 block text-[34px] leading-none font-semibold tracking-[-0.035em] tabular-nums transition-colors",
                  on ? "text-[#ea580c]" : can && "group-hover:text-[#44403c] dark:group-hover:text-white/80",
                )}
              >
                {pad(f.counts[s])}
              </span>
              <span className="block text-[12px] text-[#78716c] dark:text-white/55 [&_em]:font-semibold [&_em]:text-[#1c1917] [&_em]:not-italic dark:[&_em]:text-white">{meta[s]}</span>
              {i < stages.length - 1 && (
                <span className="absolute top-8 -right-2.5 z-[1] hidden size-5 place-items-center rounded-full border border-[#ebe7e3] bg-white text-[#a8a29e] lg:grid dark:border-white/10 dark:bg-card">
                  <ChevronRight className="size-3" strokeWidth={2.4} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* how today's orders split across the stages */}
      <div className="mt-[18px] flex h-2 gap-[3px]" role="img" aria-label={stages.map((s) => `${STAGE[s].label} ${f.counts[s]}`).join(", ")}>
        {stages.map((s) =>
          f.counts[s] ? (
            <motion.span
              key={s}
              layout
              className="block rounded-[4px]"
              style={{ flexGrow: f.counts[s], flexBasis: 0, background: BAR[s], opacity: focus && focus !== s && focus !== "late" ? 0.35 : 1 }}
              title={`${STAGE[s].label}: ${f.counts[s]}`}
            />
          ) : null,
        )}
      </div>
    </section>
  );
}

function Late({ n }: { n: number }) {
  return <span className="text-[#b91c1c] dark:text-red-400"> · {n} late</span>;
}

/* ---------------------------------------------------------------- live orders board */

type Channel = "all" | ServiceType;

interface BoardRow {
  id: string;
  name: string;
  where: string;
  type: ServiceType;
  stage: Exclude<Stage, "delivered">;
  items: string[];
  /** the dishes as the kitchen sees them (size, notes, ticked off) */
  lines: KitchenItem[];
  /** bill for the order, from menu prices */
  total?: number;
  count: number;
  late: boolean;
  /** shown time, bar fill (0–1), bar colour and the note beside the time */
  time: number;
  fill: number;
  tone: string;
  note: string;
  noteTone?: string;
  /** seconds since it arrived, for "oldest first" */
  age: number;
}

const GREEN = "#16a34a";
const AMBER = "#d97706";
const RED = "#dc2626";

/** "Dine-in · T7" → "Table 7", "Delivery · Foodpanda" → "Foodpanda", "Takeaway · Hamza" → "Takeaway". */
function whereOf(source: string, type: ServiceType) {
  const [, rest = ""] = source.split(" · ");
  if (type === "dine-in") return /^T\d+$/.test(rest) ? `Table ${rest.slice(1)}` : rest ? `Table ${rest}` : "Dine-in";
  if (type === "delivery") return rest || "Delivery";
  return "Takeaway";
}

function rowOf(t: LiveTicket): BoardRow {
  const base = { id: t.id, name: customerOf(t.id, t.source), where: whereOf(t.source, t.type), type: t.type, items: t.items.map((i) => i.name), lines: t.items, count: t.items.reduce((a, i) => a + i.qty, 0), age: t.elapsed + t.waitingSec };
  if (t.status === "new") {
    const late = t.elapsed > ACCEPT_SEC;
    return { ...base, stage: "new", late, time: t.elapsed, fill: Math.min(1, t.elapsed / ACCEPT_SEC), tone: late ? RED : GREEN, note: late ? `${mins(t.elapsed - ACCEPT_SEC)} late` : "accept", noteTone: late ? "text-[#b91c1c] font-semibold dark:text-[#fca5a5]" : undefined };
  }
  if (t.status === "ready") {
    const late = t.waitingSec > PICKUP_SEC;
    return { ...base, stage: "ready", late, time: t.waitingSec, fill: Math.min(1, t.waitingSec / PICKUP_SEC), tone: late ? RED : GREEN, note: late ? "waiting" : "at the pass", noteTone: late ? "text-[#b91c1c] font-semibold dark:text-[#fca5a5]" : undefined };
  }
  const late = t.elapsed > lateAfter();
  const warn = t.elapsed >= warnAfter();
  return {
    ...base,
    stage: "preparing",
    late,
    time: t.elapsed,
    fill: Math.min(1, t.elapsed / lateAfter()),
    tone: late ? RED : warn ? AMBER : GREEN,
    note: late ? `${mins(t.elapsed - lateAfter())} late` : `of ${lateAfter() / 60} min`,
    noteTone: late ? "text-[#b91c1c] font-semibold dark:text-[#fca5a5]" : warn ? "text-[#b45309] font-semibold dark:text-[#fcd34d]" : undefined,
  };
}

const NEXT: Record<"new" | "preparing" | "ready", { label: string; icon: typeof Check; done: (id: string) => string; key: string }> = {
  new: { label: "Accept", icon: Check, done: (id) => `${id} accepted, kitchen is cooking`, key: "bg-[#ea580c] hover:bg-[#c2410c]" },
  preparing: { label: "Mark ready", icon: ChefHat, done: (id) => `${id} is ready at the pass`, key: "bg-[#1c1917] hover:bg-[#292524] dark:bg-[#292524] dark:hover:bg-[#3f3a36]" },
  ready: { label: "Hand over", icon: HandPlatter, done: (id) => `${id} handed over`, key: "bg-[#16a34a] hover:bg-[#15803d]" },
};

/** Ink for the TIMER figure: green on time, amber close, red late, indigo with a rider. */
const TIMER_INK: Record<string, string> = { [GREEN]: "#15803d", [AMBER]: "#b45309", [RED]: "#dc2626", "#4f46e5": "#4338ca" };
/** The same inks lifted for the dark ticket sheet. */
const TIMER_INK_DARK: Record<string, string> = { [GREEN]: "dark:!text-[#4ade80]", [AMBER]: "dark:!text-[#fbbf24]", [RED]: "dark:!text-[#f87171]", "#4f46e5": "dark:!text-[#a5b4fc]" };

/** Second line of the ticket: "TABLE 12 · DINE-IN", "FOODPANDA · DELIVERY", "TAKEAWAY · COUNTER". */
function placeOf(r: BoardRow) {
  if (r.stage === "out") return `${r.where} · ON THE WAY`.toUpperCase();
  if (r.type === "dine-in") return `${r.where} · DINE-IN`.toUpperCase();
  return r.type === "delivery" ? `${r.where} · DELIVERY`.toUpperCase() : "TAKEAWAY · COUNTER";
}

function Ticket({ r, onAct }: { r: BoardRow; onAct: (r: BoardRow) => void }) {
  const { now } = useKitchen();
  const opened = useOpenedAt();
  const next = r.stage === "out" ? null : NEXT[r.stage];
  const notes = r.lines.flatMap((l) => (l.note ? [l.note] : []));
  // the kitchen counts seconds from when this screen opened; turn the ticket's age into a time of day
  const placed = opened ? clock(opened + (now - r.age) * 1000) : "--:--";
  const stamp = r.late ? { text: "LATE", cls: "border-[#dc2626] text-[#dc2626] dark:border-[#f87171] dark:text-[#f87171]" } : r.stage === "ready" ? { text: "READY", cls: "border-[#16a34a] text-[#16a34a] dark:border-[#4ade80] dark:text-[#4ade80]" } : null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -14 }}
      transition={{ type: "spring", stiffness: 380, damping: 32 }}
      className="flex snap-start flex-col"
    >
      <div
        className="relative flex flex-1 flex-col px-[13px] pt-[22px] pb-[24px] font-ticket text-kot-ink drop-shadow-[0_10px_10px_rgba(28,25,23,0.18)] dark:drop-shadow-[0_10px_12px_rgba(0,0,0,0.45)]"
        style={PAPER}
        aria-label={`Order ${r.id}, ${STAGE[r.stage].label}${r.late ? ", running late" : ""}`}
      >
        <span className="text-center text-[10px] tracking-[0.12em] text-kot-faint">SPICE ROUTE · KOT</span>
        <span className="mt-0.5 text-center text-[19px] leading-tight font-bold">{r.id}</span>
        <span className="mt-0.5 truncate text-center text-[11px] font-bold">{placeOf(r)}</span>
        <span className="mt-0.5 truncate text-center text-[10px] text-kot-faint tabular-nums">
          {placed} · {r.name.split(" ")[0].toUpperCase()}
        </span>
        {stamp && (
          <span className="mt-[7px] text-center">
            <span className={cn("inline-block -rotate-6 rounded-md border-2 px-1.5 py-px text-[13px] font-bold tracking-[0.1em] opacity-90", stamp.cls)}>{stamp.text}</span>
          </span>
        )}

        <span className="-mx-0.5 my-[9px] border-t-[1.5px] border-dashed border-kot-rule" />
        <ul>
          {r.lines.map((l, i) => (
            <li key={i} className={cn("mt-[5px] grid grid-cols-[22px_minmax(0,1fr)] text-[11.5px] leading-[1.35] first:mt-0", l.done && "text-[#a8a29e] line-through dark:text-kot-faint")}>
              <b className="font-bold">{l.qty}×</b>
              <span className="break-words">
                {l.name.toUpperCase()}
                {l.detail && <small className="block text-[10px] text-kot-faint">{l.detail}</small>}
              </span>
            </li>
          ))}
        </ul>
        {notes.map((n) => (
          <span key={n} className="mt-1.5 text-center">
            <span className="bg-[#fde68a] px-1 text-[10px] font-bold dark:bg-[#fcd34d]/20 dark:text-[#fcd34d]">NOTE: {n.toUpperCase()}</span>
          </span>
        ))}

        {/* push the totals to the bottom so every ticket on the rail lines up */}
        <span className="flex-1" />
        <span className="-mx-0.5 my-[9px] border-t-[1.5px] border-dashed border-kot-rule" />
        <span className="flex items-baseline justify-between text-[11px]">
          {r.stage === "out" ? "ETA" : "TIMER"}
          <b className={cn("text-[15px] font-bold tabular-nums", TIMER_INK_DARK[r.tone] ?? "dark:!text-[#4ade80]")} style={{ color: TIMER_INK[r.tone] ?? "#15803d" }}>
            {mmss(r.time)}
          </b>
        </span>
        <span className="mt-[3px] flex items-baseline justify-between text-[11px] text-kot-faint">
          BILL
          <span className="tabular-nums">{r.total ? rs(r.total) : "—"}</span>
        </span>
      </div>

      {next ? (
        <button
          type="button"
          onClick={() => onAct(r)}
          aria-label={`${next.label} ${r.id}`}
          className={cn(
            "mt-3 flex h-10 items-center justify-center gap-[7px] rounded-[11px] text-[12.5px] font-bold text-white shadow-[0_3px_0_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.18)] transition-[transform,background-color] active:translate-y-[2px] active:shadow-[0_1px_0_rgba(0,0,0,0.25)]",
            next.key,
          )}
        >
          <next.icon className="size-[15px]" strokeWidth={2.2} />
          {next.label}
        </button>
      ) : (
        <span className="mt-3 flex h-10 items-center justify-center gap-[7px] rounded-[11px] border border-[#e7e5e4] bg-white text-[12.5px] font-bold text-[#4338ca] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#a5b4fc]">
          <MapPin className="size-[15px]" /> With the rider
        </span>
      )}
    </motion.div>
  );
}

export function LiveOrders({ query = "", focus = null, onFocus = () => {} }: { query?: string; focus?: Focus; onFocus?: (f: Focus) => void }) {
  const { tickets, advance } = useKitchen();
  const { items: menu } = useMenu();
  const flow = useOrderFlow();
  const [channel, setChannel] = useState<Channel>("all");
  const rail = useRef<HTMLDivElement>(null);

  const rows = useMemo<BoardRow[]>(() => {
    // one name per customer on the rail, even when two demo tickets hash to the same one
    const used = new Set<string>(flow.road.map((r) => r.customer));
    const live = tickets.map((t) => {
      const r = rowOf(t);
      let name = r.name;
      for (let i = DEMO_CUSTOMERS.indexOf(name) + 1; used.has(name) && i <= DEMO_CUSTOMERS.length * 2; i++) name = DEMO_CUSTOMERS[i % DEMO_CUSTOMERS.length];
      used.add(name);
      return { ...r, name, total: t.items.reduce((a, k) => a + priced(menu, k).total, 0) };
    });
    const road: BoardRow[] = flow.road.map((r) => {
      const dishes = r.items.map((id) => menu.find((m) => m.id === id));
      return {
        id: r.id,
        name: r.customer,
        where: r.platform,
        type: "delivery",
        stage: "out",
        late: false,
        items: dishes.map((d, i) => d?.name ?? r.items[i]),
        lines: dishes.map((d, i) => ({ qty: 1, name: d?.name ?? r.items[i], station: d?.station ?? "Kitchen", done: true })),
        count: r.items.length,
        total: dishes.reduce((a, d) => a + (d ? (d.variants?.[0]?.price ?? d.price) : 0), 0),
        time: r.leftSec,
        fill: 1 - r.leftSec / r.etaSec,
        tone: "#4f46e5",
        note: r.leftSec ? "to arrive" : "arriving",
        age: 0,
      };
    });
    return [...live, ...road].sort((a, b) => b.age - a.age);
  }, [tickets, flow.road, menu]);

  const term = query.trim().toLowerCase();
  const inFocus = (r: BoardRow) => (focus === "late" ? r.late : focus ? r.stage === focus : true);
  const matches = (r: BoardRow) => !term || `${r.id} ${r.name} ${r.where} ${r.items.join(" ")}`.toLowerCase().includes(term);
  const pool = rows.filter((r) => inFocus(r) && matches(r));
  const shown = pool.filter((r) => channel === "all" || r.type === channel);

  const act = (r: BoardRow) => {
    if (r.stage === "out") return;
    advance(r.id);
    toast.success(NEXT[r.stage].done(r.id));
  };

  // one "page" of tickets per arrow press
  const page = (dir: 1 | -1) => rail.current?.scrollBy({ left: dir * rail.current.clientWidth, behavior: "smooth" });

  // which side arrows to show: only where there are more tickets to see
  const [edges, setEdges] = useState({ prev: false, next: false });
  const measure = () => {
    const el = rail.current;
    if (!el) return;
    const prev = el.scrollLeft > 4;
    const next = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((e) => (e.prev === prev && e.next === next ? e : { prev, next }));
  };
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  });

  const CHANNELS: { id: Channel; label: string }[] = [
    { id: "all", label: "All" },
    { id: "dine-in", label: "Dine-in" },
    { id: "takeaway", label: "Takeaway" },
    { id: "delivery", label: "Delivery" },
  ];

  return (
    <section className={cn(PANEL, "flex min-w-0 flex-col px-[18px] pt-4 pb-[18px]")} aria-label="Live orders">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5 px-1.5">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-5 font-semibold tracking-[-0.01em]">Live orders</h2>
          <p className="mt-0.5 text-[12.5px] leading-4 text-[#78716c] dark:text-white/55">Tickets on the pass rail</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <AnimatePresence>
            {focus && (
              <motion.button
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                type="button"
                onClick={() => onFocus(null)}
                className="flex items-center gap-1 rounded-full bg-[#fff3eb] py-[5px] pr-2 pl-[11px] text-[12px] font-semibold text-[#c2410c] hover:bg-[#ffe8d6] dark:bg-[#ea580c]/15 dark:text-[#fdba74]"
              >
                {focus === "late" ? "Running late" : STAGE[focus].label}
                <X className="size-3.5" />
              </motion.button>
            )}
          </AnimatePresence>
          {/* same segmented control as Top dishes' Today / Week / Month */}
          <div className="flex rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06]" role="tablist" aria-label="Order type">
            {CHANNELS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={channel === c.id}
                onClick={() => setChannel(c.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap transition-colors",
                  channel === c.id
                    ? "bg-white text-[#1c1917] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/15 dark:text-white"
                    : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* the steel pass rail the tickets hang from */}
      <div className="@container relative mt-4 px-1.5">
        <div className={cn(RAIL, "z-[3]")} />
        <div
          ref={rail}
          onScroll={measure}
          className="-mt-3 grid snap-x snap-mandatory scroll-px-2 auto-cols-[calc((100cqw-30px)/2)] @[600px]:auto-cols-[calc((100cqw-44px)/3)] @[980px]:auto-cols-[calc((100cqw-58px)/4)] grid-flow-col gap-3.5 overflow-x-auto px-2 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <AnimatePresence initial={false}>
            {shown.map((r) => (
              <Ticket key={`${r.id}-${r.stage}`} r={r} onAct={act} />
            ))}
          </AnimatePresence>
        </div>

        {/* page through the rail: round arrows on each side, centred on the tickets */}
        {(["prev", "next"] as const).map((side) => (
          <AnimatePresence key={side}>
            {edges[side] && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={{ duration: 0.15 }}
                onClick={() => page(side === "prev" ? -1 : 1)}
                aria-label={side === "prev" ? "Earlier tickets" : "Later tickets"}
                className={cn(
                  "absolute top-[calc(50%-14px)] z-[4] grid size-10 -translate-y-1/2 place-items-center rounded-full bg-white text-[#1c1917] shadow-[0_8px_20px_-8px_rgba(28,25,23,0.45),0_0_0_1px_rgba(28,25,23,0.06)] transition-colors hover:bg-[#1c1917] hover:text-white dark:bg-[#292524] dark:text-white",
                  side === "prev" ? "-left-3" : "-right-3",
                )}
              >
                {side === "prev" ? <ChevronLeft className="size-[18px]" strokeWidth={2.4} /> : <ChevronRight className="size-[18px]" strokeWidth={2.4} />}
              </motion.button>
            )}
          </AnimatePresence>
        ))}
        {!shown.length && <p className="py-12 text-center text-[13px] text-[#78716c] dark:text-muted-foreground">{term ? `No order matches “${query}”.` : "The rail is clear. No orders right now."}</p>}
      </div>

      {/* the pass at a glance */}
      <div className="mt-auto grid grid-cols-2 gap-2.5 pt-5 sm:grid-cols-4">
        {[
          { k: "On the rail", v: String(shown.length), tone: "" },
          { k: "Running late", v: String(flow.late.length), tone: flow.late.length ? "text-[#b91c1c] dark:text-red-400" : "" },
          { k: "Avg prep", v: `${Math.max(1, Math.round(flow.avgPrepSec / 60))} min`, tone: "" },
          { k: "Waiting at the pass", v: String(flow.ready.length), tone: flow.ready.length ? "text-[#15803d] dark:text-green-400" : "" },
        ].map((x) => (
          <div key={x.k} className="flex items-center justify-between gap-2 rounded-xl bg-[#f8f7f5] px-3 py-2.5 dark:bg-white/[0.04]">
            <span className="truncate text-[11.5px] text-[#78716c] dark:text-white/55">{x.k}</span>
            <b className={cn("text-[15px] font-semibold tabular-nums", x.tone)}>{x.v}</b>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- kitchen load */

type LoadState = "quiet" | "steady" | "busy" | "full";

const LOAD: Record<LoadState, { label: string; icon: typeof Check; pill: string; bar: string }> = {
  quiet: { label: "Quiet", icon: CircleCheck, pill: "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400", bar: "bg-[#16a34a]" },
  steady: { label: "Steady", icon: Minus, pill: "bg-[#f5f5f4] text-[#57534e] dark:bg-white/10 dark:text-white/70", bar: "bg-[#78716c]" },
  busy: { label: "Busy", icon: TrendingUp, pill: "bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]", bar: "bg-[#ea580c]" },
  full: { label: "Full", icon: CircleAlert, pill: "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400", bar: "bg-[#dc2626]" },
};

const loadOf = (n: number, cap: number): LoadState => {
  const r = n / cap;
  return r >= 1 ? "full" : r >= 0.75 ? "busy" : r >= 0.35 ? "steady" : "quiet";
};

/** The food each station cooks, shown on its tile. Every photo fits fully inside the same box on the
    right of the tile (never cropped by the edge); the naan is a round plate photo, the rest are cut-outs. */
const STATION_PHOTO: Record<Station, { src: string; className: string }> = {
  Kitchen: { src: "/images/types/desi.webp", className: "size-full object-contain drop-shadow-[0_8px_8px_rgba(28,25,23,0.2)]" },
  BBQ: { src: "/images/types/bbq.webp", className: "size-full object-contain drop-shadow-[0_8px_8px_rgba(28,25,23,0.2)]" },
  Tandoor: {
    src: "/images/categories/breads.webp",
    className: "size-[86%] rounded-full border-[3px] border-white object-cover shadow-[0_8px_14px_-8px_rgba(28,25,23,0.45)] dark:border-white/10",
  },
  Bar: { src: "/images/types/drinks.webp", className: "h-[92%] w-auto object-contain drop-shadow-[0_8px_8px_rgba(28,25,23,0.2)]" },
};

/** One tile per station: its food, how many tickets it holds against what it can take, and a slot bar. */
export function KitchenLoad() {
  const { tickets } = useKitchen();
  const stations = (Object.keys(STATION_CAPACITY) as Station[]).map((s) => {
    // a station is loaded by every open ticket that still has a dish for it
    const open = tickets.filter((t) => t.status !== "ready" && t.items.some((i) => i.station === s && !i.done));
    const cap = STATION_CAPACITY[s];
    return { s, cap, n: open.length, state: loadOf(open.length, cap), avgSec: avg(open.map((t) => t.elapsed)), oldestSec: Math.max(0, ...open.map((t) => t.elapsed)) };
  });
  const total = tickets.filter((t) => t.status !== "ready").length;
  const used = stations.reduce((a, x) => a + Math.min(x.n, x.cap), 0);
  const cap = stations.reduce((a, x) => a + x.cap, 0);
  const overall = loadOf(used, cap);
  const O = LOAD[overall];
  const m = (sec: number) => `${Math.max(1, Math.round(sec / 60))}m`;

  return (
    <section className={cn(PANEL, "px-[18px] py-4")} aria-label="Kitchen load">
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Kitchen load</h2>
        <span className="text-[12.5px] text-[#78716c] dark:text-white/55">right now</span>
        <span className="ml-auto text-[12.5px] text-[#78716c] dark:text-white/55">
          <b className="font-semibold text-[#1c1917] tabular-nums dark:text-white">{total}</b> open tickets
        </span>
        <span className={cn("inline-flex items-center gap-1 rounded-full py-0.5 pr-2 pl-1.5 text-[11.5px] font-semibold tabular-nums", O.pill)}>
          <O.icon className="size-3" strokeWidth={2.6} />
          {Math.round((used / cap) * 100)}% {O.label}
        </span>
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2.5">
        {stations.map(({ s, cap: c, n, state, avgSec, oldestSec }) => {
          const L = LOAD[state];
          const photo = STATION_PHOTO[s];
          return (
            <div
              key={s}
              className={cn(
                "@container relative flex h-[142px] flex-col overflow-hidden rounded-2xl border pt-[13px] pr-[108px] pb-3 pl-3.5 @[260px]:pr-[120px]",
                state === "full"
                  ? "border-[#fbd0d0] bg-[linear-gradient(135deg,#ffffff_45%,#fff6f6)] dark:border-red-500/30 dark:bg-none dark:bg-red-500/[0.06]"
                  : "border-[#efebe7] bg-[linear-gradient(135deg,#ffffff_45%,#faf7f4)] dark:border-white/[0.07] dark:bg-none dark:bg-white/[0.03]",
              )}
            >
              <span className="pointer-events-none absolute top-1/2 right-3 flex size-[84px] -translate-y-1/2 items-center justify-center select-none @[260px]:size-[96px]">
                {/* eslint-disable-next-line @next/next/no-img-element -- fixed local food artwork */}
                <img src={photo.src} alt="" aria-hidden draggable={false} className={photo.className} />
              </span>
              <span className="relative text-[13px] font-semibold">{s}</span>
              <span className="relative mt-1.5 flex items-baseline gap-1">
                <b className="text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{n}</b>
                <span className="text-[11.5px] text-[#a8a29e]">/ {c} tickets</span>
              </span>
              <span className={cn("relative mt-[7px] inline-flex items-center gap-1 self-start rounded-full py-0.5 pr-2 pl-1.5 text-[11px] font-semibold", L.pill)}>
                <L.icon className="size-[11px]" strokeWidth={2.6} />
                {L.label}
              </span>
              <span
                className="relative mt-auto grid w-full gap-0.5"
                style={{ gridTemplateColumns: `repeat(${c}, minmax(0, 1fr))` }}
                role="meter"
                aria-valuemin={0}
                aria-valuemax={c}
                aria-valuenow={Math.min(n, c)}
                aria-label={`${s}: ${n} of ${c} tickets`}
              >
                {Array.from({ length: c }, (_, i) => (
                  <i key={i} className={cn("h-[5px] rounded-[3px] transition-colors duration-500", i < n ? L.bar : "bg-[#efebe7] dark:bg-white/10")} />
                ))}
              </span>
              <span className="relative mt-[5px] flex w-full justify-between gap-2 text-[10.5px] whitespace-nowrap text-[#a8a29e] tabular-nums">
                <span>{n ? `avg ${m(avgSec)}` : "free"}</span>
                {n > 0 && <span>oldest {m(oldestSec)}</span>}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
