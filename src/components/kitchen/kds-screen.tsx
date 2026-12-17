"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { toast } from "@/lib/toast";
import { LayoutGrid, ChevronLeft, ChevronRight } from "lucide-react";
import { useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import { TicketCard } from "./ticket-card";
import { TicketMeta } from "./new-ticket-toast";
import { RAIL } from "./kot-paper";
import type { Station, TicketStatus } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE, STAT_TONE, STAT_CARD_BUTTON, STAT_CARD_ON } from "@/components/stat-card-style";
import { playTicketSound } from "@/lib/sound";
import { getSettings } from "@/lib/settings";
import { ScreenHeading } from "@/components/screen-heading";

const STATIONS: (Station | "All")[] = ["All", "Kitchen", "BBQ", "Tandoor", "Bar"];

/** What each station cooks, shown under its circle. */
const STATION_PHOTO: Record<Station, string> = {
  Kitchen: "/images/categories/curries.webp",
  BBQ: "/images/categories/bbq.webp",
  Tandoor: "/images/categories/breads.webp",
  Bar: "/images/categories/drinks.webp",
};
const STATION_NOTE: Record<Station | "All", string> = {
  All: "every station",
  Kitchen: "curries & rice",
  BBQ: "tikka & kebab",
  Tandoor: "naan & roti",
  Bar: "drinks",
};

type View = "all" | TicketStatus;

const CATEGORIES: { status: View; change: number; label: string; short: string; photo: string; hint: string; dot: string; empty: string }[] = [
  { status: "all", change: 12.4, label: "All orders", short: "All orders", photo: "/images/kitchen/all.webp", hint: "everything on the rail", dot: "bg-[#78716c]", empty: "No open orders right now" },
  { status: "new", change: 6.0, label: "New", short: "New", photo: "/images/kitchen/new-clean.webp?v=3", hint: "waiting to start", dot: "bg-[#2563eb]", empty: "No new tickets" },
  { status: "preparing", change: 9.1, label: "Cooking", short: "Cooking", photo: "/images/overview/preparing.webp", hint: "on the fire", dot: "bg-[#d97706]", empty: "Nothing on the fire" },
  { status: "ready", change: 4.2, label: "Serve", short: "Serve", photo: "/images/overview/ready.webp", hint: "at the pass", dot: "bg-[#16a34a]", empty: "Nothing waiting to go out" },
];

/** Receipts are never shrunk past this, so they stay readable from across the pass. */
const MIN_SCALE = 0.7;

function forStation(t: LiveTicket, station: Station | "All") {
  return station === "All" || t.items.some((i) => i.station === station);
}

export function KdsScreen() {
  const { tickets: allTickets, lastArrival, now, advance, handOver } = useKitchen();
  // a cooked dine-in ticket the kitchen has sent to the waiter is no longer on this board
  const tickets = allTickets.filter((t) => t.handed !== true);
  const [station, setStation] = useState<Station | "All">("All");
  const rootRef = useRef<HTMLDivElement>(null);

  // chime + toast when a new ticket lands
  // start from whatever already arrived, so opening the screen doesn't announce an old ticket
  const seen = useRef<string | null>(lastArrival?.id ?? null);
  useEffect(() => {
    if (!lastArrival || seen.current === lastArrival.id) return;
    seen.current = lastArrival.id;
    const t = tickets.find((x) => x.id === lastArrival.id);
    // Settings › Kitchen › new-ticket sound
    if (t) playTicketSound(getSettings().ticketSound);
    if (t)
      toast.success(`New ticket ${t.id}`, {
        className: "eyebrow-new-order",
        description: <TicketMeta type={t.type} source={t.source} items={t.items.reduce((a, i) => a + i.qty, 0)} />,
      });
    // only react to new arrivals, not to every timer tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastArrival?.id]);

  const visible = tickets.filter((t) => forStation(t, station));
  const [view, setView] = useState<View>("all");
  const byView = (view === "all" ? visible : visible.filter((t) => t.status === view));

  // rail paging: arrows show only where there are more tickets that way
  const railRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ prev: false, next: false });
  const measure = () => {
    const el = railRef.current;
    if (!el) return;
    const prev = el.scrollLeft > 4;
    const next = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges((e) => (e.prev === prev && e.next === next ? e : { prev, next }));
  };
  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  });
  // fit the receipts to the rail: shrink them just enough that the tallest one shows from header to button
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const rail = railRef.current;
    const sheet = sheetRef.current;
    if (!rail || !sheet) return;
    const fit = () => {
      // offsetHeight is the unzoomed height, and ignores the tickets' enter animations
      const natural = sheet.offsetHeight;
      if (!natural || !rail.clientHeight) return;
      const next = Math.min(1, Math.max(MIN_SCALE, Math.floor((rail.clientHeight / natural) * 100) / 100));
      if (Math.abs(next - scale) > 0.009) setScale(next);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(rail);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [scale]);
  const page = (dir: 1 | -1) => railRef.current?.scrollBy({ left: dir * railRef.current.clientWidth * 0.9, behavior: "smooth" });

  const shown = byView;

  const stationCount = (s: Station | "All") =>
    tickets.filter((t) => t.status !== "ready").reduce((a, t) => a + t.items.filter((i) => !i.done && (s === "All" || i.station === s)).reduce((n, i) => n + i.qty, 0), 0);


  return (
    <div ref={rootRef} className="flex h-[calc(100svh-4rem)] min-h-0 flex-col bg-[#f5f4f2] md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem] dark:bg-sidebar [&:fullscreen]:h-svh [&:fullscreen]:pt-0">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3 sm:px-6 md:border-b-0 md:px-px md:pt-px md:pb-1">
        <ScreenHeading className="w-full pb-1" trail={[{ label: "Restaurant" }, { label: "Kitchen" }]} title="Kitchen" description="Live tickets by station, from new to ready to serve" />
        {/* order categories as photo cards, like the Overview's stat cards: each photo shows what the category means */}
        <div className={cn(STAT_GRID, "w-full grid-cols-2")} role="tablist" aria-label="Order category">
          {CATEGORIES.map((c) => {
            const n = c.status === "all" ? visible.length : visible.filter((t) => t.status === c.status).length;
            const on = view === c.status;
            return (
              <button
                key={c.status}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setView(c.status)}
                className={cn(STAT_CARD, STAT_CARD_BUTTON, on && STAT_CARD_ON)}
              >
                {c.status === "ready" ? (
                  <>
                    {/* the salad bowl sits low on the right, its bright backdrop melting into the white on the left */}
                    {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
                    <img
                      src="/images/kitchen/ready-salad.webp"
                      alt=""
                      aria-hidden
                      draggable={false}
                      className="pointer-events-none absolute inset-y-0 right-0 h-full w-[56%] object-cover object-[right_bottom] select-none sm:w-[64%] [mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.35)_16%,black_40%)]"
                    />
                    {/* same text as the other cards: number, label, then the change on the bottom line */}
                    <span className={STAT_BODY}>
                      <span className={STAT_VALUE}>{String(n).padStart(2, "0")}</span>
                      <span className={STAT_LABEL}>
                        <span className="sm:hidden">{c.short}</span>
                        <span className="hidden sm:inline">{c.label}</span>
                      </span>
                      <span className={cn(STAT_FOOT, c.change >= 0 ? STAT_TONE.good : STAT_TONE.bad)}>
                        {c.change >= 0 ? "+" : "−"}
                        {Math.abs(c.change).toFixed(1)}%
                      </span>
                    </span>
                  </>
                ) : c.status === "preparing" ? (
                  <>
                    {/* the pan on the fire fills the right side and melts into the white on its left */}
                    {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
                    <img
                      src="/images/kitchen/cooking.webp"
                      alt=""
                      aria-hidden
                      draggable={false}
                      className="pointer-events-none absolute inset-y-0 right-0 h-full w-[52%] origin-[85%_90%] scale-[1.14] object-cover object-[35%_75%] select-none sm:w-[58%] [mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.2)_14%,rgba(0,0,0,0.75)_32%,black_46%)]"
                    />
                    {/* same text as the other cards: number, label, then the change on the bottom line */}
                    <span className={STAT_BODY}>
                      <span className={STAT_VALUE}>{String(n).padStart(2, "0")}</span>
                      <span className={STAT_LABEL}>{c.label}</span>
                      <span className={cn(STAT_FOOT, c.change >= 0 ? STAT_TONE.good : STAT_TONE.bad)}>
                        {c.change >= 0 ? "+" : "−"}
                        {Math.abs(c.change).toFixed(1)}%
                      </span>
                    </span>
                  </>
                ) : (
                <>
                {/* number + label read as one group; the change sits on the bottom padding line (same as the Overview cards) */}
                <span className={STAT_BODY}>
                  <span className={STAT_VALUE}>{String(n).padStart(2, "0")}</span>
                  <span className={STAT_LABEL}>
                    <span className="sm:hidden">{c.short}</span>
                    <span className="hidden sm:inline">{c.label}</span>
                  </span>
                  <span className={cn(STAT_FOOT, c.change >= 0 ? STAT_TONE.good : STAT_TONE.bad)}>
                    {c.change >= 0 ? "+" : "−"}
                    {Math.abs(c.change).toFixed(1)}%
                  </span>
                </span>
                {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
                <img
                  src={c.photo}
                  alt=""
                  aria-hidden
                  draggable={false}
                  className={cn(
                    "pointer-events-none absolute top-0 right-0 h-full object-cover object-right select-none",
                    // the KOT art keeps a 24px gap on its right (same as the text's left padding), so it gets more room and a shorter fade
                    c.status === "new"
                      ? "w-[50%] [mask-image:linear-gradient(to_right,transparent_4%,black_48%)] sm:w-[62%] sm:[mask-image:linear-gradient(to_right,transparent_6%,black_26%)]"
                      : "w-[50%] [mask-image:linear-gradient(to_right,transparent_4%,black_48%)]",
                  )}
                />
                </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* stations in one slim row, so the receipts below get the height: photo, name, tickets and dishes still to cook */}
      <div className="px-4 pt-3 sm:px-6 md:px-px">
        <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Station">
          {STATIONS.map((st) => {
            const on = station === st;
            // same tickets the rail shows when this station is picked
            const tickets_ = tickets.filter((t) => forStation(t, st)).length;
            return (
              <button
                key={st}
                type="button"
                role="tab"
                aria-selected={on}
                title={STATION_NOTE[st]}
                onClick={() => setStation(st)}
                className={cn(
                  "flex h-12 shrink-0 items-center gap-2.5 rounded-full border bg-white py-1 pr-2 pl-1 text-left transition-colors dark:bg-card",
                  on ? "border-[#ea580c] shadow-[0_0_0_1px_#ea580c]" : "border-[#ece8e4] hover:border-[#fdba74] dark:border-white/[0.08]",
                )}
              >
                {st === "All" ? (
                  <span className="grid size-10 place-items-center rounded-full bg-[#1c1917] text-white">
                    <LayoutGrid className="size-[18px]" />
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- fixed local station photo
                  <img src={STATION_PHOTO[st]} alt="" className="size-10 rounded-full object-cover" />
                )}
                <span className="min-w-[56px] leading-tight">
                  <span className={cn("block text-[13px] font-semibold", on && "text-[#c2410c] dark:text-[#fdba74]")}>{st}</span>
                  <span className="block text-[11px] text-muted-foreground tabular-nums">
                    {tickets_} ticket{tickets_ === 1 ? "" : "s"}
                  </span>
                </span>
                <b title="Dishes still to cook" className="grid h-7 min-w-7 place-items-center rounded-full bg-[#ea580c] px-2 text-[12px] font-bold text-white tabular-nums">
                  {stationCount(st)}
                </b>
              </button>
            );
          })}
        </div>
      </div>

      {/* the pass rail: the chosen category's tickets hang here, oldest first */}
      <LayoutGroup>
        <div className="relative flex min-h-0 flex-1 flex-col px-4 pt-3 pb-2 sm:px-6 md:px-px">
          <div className={cn(RAIL, "z-[2] shrink-0")} />
          <div
            ref={railRef}
            onScroll={measure}
            className="-mt-3 min-h-0 flex-1 snap-x snap-mandatory scroll-px-3 overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <div ref={sheetRef} style={{ zoom: scale }} className="grid w-max min-w-full auto-cols-[300px] grid-flow-col content-start gap-5 px-3 pb-2">
            <AnimatePresence mode="popLayout" initial={false}>
              {shown.map((t) => (
                <TicketCard
                  key={t.id}
                    ticket={t}
                    station={station}
                    isNew={t.status === "new"}
                    now={now}
                    onAdvance={() => (t.status === "ready" ? handOver(t.id) : advance(t.id))}
                  />
              ))}
            </AnimatePresence>
            </div>
          </div>
          {shown.length === 0 && <p className="absolute inset-x-0 top-24 text-center text-sm text-muted-foreground">{CATEGORIES.find((c) => c.status === view)?.empty}</p>}

          {/* page through the rail */}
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
                    "absolute top-[38%] z-[4] grid size-11 place-items-center rounded-full bg-white text-[#1c1917] shadow-[0_8px_20px_-8px_rgba(28,25,23,0.45),0_0_0_1px_rgba(28,25,23,0.06)] transition-colors hover:bg-[#1c1917] hover:text-white dark:bg-[#292524] dark:text-white",
                    side === "prev" ? "left-2" : "right-2",
                  )}
                >
                  {side === "prev" ? <ChevronLeft className="size-5" strokeWidth={2.4} /> : <ChevronRight className="size-5" strokeWidth={2.4} />}
                </motion.button>
              )}
            </AnimatePresence>
          ))}
        </div>
      </LayoutGroup>
    </div>
  );
}
