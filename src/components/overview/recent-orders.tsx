"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { ArrowUpRight, Minus, Plus } from "lucide-react";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { useMenu } from "@/components/menu/menu-store";
import { usePos } from "@/components/pos/pos-store";
import { DishImage } from "@/components/terminal/dish-image";
import { DEMO_CUSTOMERS, initials, mapPins } from "@/lib/overview-data";
import type { KitchenItem, ServiceType, TicketStatus } from "@/lib/pos-data";
import type { MenuItem } from "@/lib/menu-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CARD } from "./overview-cards";
import { CityStreets } from "./street-map";

/* ---------------------------------------------------------------- live map */

export function LiveMap() {
  const riders = mapPins.filter((p) => p.role === "Rider").length;
  return (
    <div className={cn(CARD, "relative h-[220px] overflow-hidden p-0")}>
      <svg viewBox="0 0 360 200" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" aria-hidden>
        <CityStreets />
      </svg>
      {mapPins.map((p, i) => (
        <motion.div
          key={p.name}
          initial={{ opacity: 0, y: -10, scale: 0.6 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ delay: 0.2 + i * 0.07, type: "spring", stiffness: 380, damping: 22 }}
          style={{ left: `${(p.x / 360) * 100}%`, top: `${(p.y / 200) * 100}%` }}
          className="group absolute -translate-x-1/2 -translate-y-full"
        >
          <span className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-md bg-[#1a110d] px-2 py-1 text-[10.5px] whitespace-nowrap text-white opacity-0 transition-opacity group-hover:opacity-100">
            {p.name} · {p.role}
          </span>
          <span className="relative flex flex-col items-center drop-shadow-[0_6px_8px_rgba(0,0,0,0.2)]">
            <span className="grid size-9 place-items-center rounded-full bg-white p-[3px] dark:bg-[#2c2622]">
              <span className={cn("grid size-full place-items-center rounded-full bg-gradient-to-br text-[10.5px] font-semibold text-white", p.tone)}>{initials(p.name)}</span>
            </span>
            <span className="-mt-[3px] size-0 border-x-[6px] border-t-[8px] border-x-transparent border-t-white dark:border-t-[#2c2622]" />
          </span>
        </motion.div>
      ))}
      <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11.5px] font-medium shadow-sm backdrop-blur dark:bg-[#211b18]/95">
        <span className="size-1.5 rounded-full bg-green-500" /> {riders} riders live
      </div>
      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-xl bg-white/95 shadow-sm dark:bg-[#211b18]/95">
        <button type="button" aria-label="Zoom in" className="grid size-7 place-items-center hover:bg-black/5">
          <Plus className="size-3.5" />
        </button>
        <span className="h-px bg-black/5" />
        <button type="button" aria-label="Zoom out" className="grid size-7 place-items-center hover:bg-black/5">
          <Minus className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- recent orders */

const STATUS: Record<TicketStatus | "served", { label: string; badge: string; action: string }> = {
  new: { label: "NEW", badge: "bg-[#eef2ff] text-[#4f46e5] dark:bg-[#4f46e5]/20 dark:text-[#a5b4fc]", action: "Accept Order" },
  preparing: { label: "COOKING", badge: "bg-[#fff1e8] text-[#f26b2a] dark:bg-[#f26b2a]/15", action: "Mark Ready" },
  ready: { label: "READY", badge: "bg-[#ecfdf3] text-[#16a34a] dark:bg-green-500/15 dark:text-green-400", action: "Serve Now" },
  served: { label: "SERVED", badge: "bg-[#f4f4f5] text-[#71717a] dark:bg-white/10 dark:text-white/60", action: "Order Again" },
};

const TYPE: Record<ServiceType, string> = { "dine-in": "Dine-in", takeaway: "Takeaway", delivery: "Delivery" };

interface Row {
  id: string;
  name: string;
  where: string;
  status: TicketStatus | "served";
  ago: number;
  items: KitchenItem[];
}

export function customerOf(id: string, source: string) {
  const who = source.split(" · ")[1] ?? "";
  if (who && !/^[A-Z]\d+$/.test(who) && who !== "Foodpanda") return who;
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return DEMO_CUSTOMERS[h % DEMO_CUSTOMERS.length];
}

function agoLabel(sec: number) {
  if (sec < 60) return "Today, just now";
  const m = Math.floor(sec / 60);
  return m < 60 ? `Today, ${m} min ago` : `Today, ${Math.floor(m / 60)} h ago`;
}

/** Menu item and price for a kitchen line, matched by name and the size in its detail. */
export function priced(menu: MenuItem[], k: KitchenItem) {
  const item = menu.find((m) => m.name === k.name);
  if (!item) return { item: undefined, variant: undefined, total: 0 };
  const size = k.detail?.split(" · ")[0];
  const variant = item.variants?.find((v) => v.label === size) ?? item.variants?.[0];
  return { item, variant, total: (variant?.price ?? item.price) * k.qty };
}

const TONES = ["from-[#ffb489] to-[#f26b2a]", "from-[#a5b4fc] to-[#6366f1]", "from-[#86efac] to-[#16a34a]", "from-[#f9a8d4] to-[#db2777]", "from-[#fcd34d] to-[#d97706]"];

export function RecentOrders({ query = "" }: { query?: string }) {
  const { tickets, served, now, advance } = useKitchen();
  const { items: menu } = useMenu();
  const { dispatch } = usePos();
  const router = useRouter();

  const rows = useMemo<Row[]>(() => {
    const live = tickets
      .map((t) => ({ id: t.id, name: customerOf(t.id, t.source), where: t.source, status: t.status, ago: t.status === "ready" ? t.waitingSec : t.elapsed, items: t.items, start: t.startedAt }))
      .sort((a, b) => b.start - a.start);
    const done = served.map((t) => ({ id: t.id, name: customerOf(t.id, t.source), where: t.source, status: "served" as const, ago: now - t.servedAt, items: t.items, start: t.servedAt }));
    const term = query.trim().toLowerCase();
    const all = [...live, ...done];
    const hit = term ? all.filter((r) => `${r.id} ${r.name} ${r.where} ${r.items.map((i) => i.name).join(" ")}`.toLowerCase().includes(term)) : all;
    return hit.slice(0, 6);
  }, [tickets, served, now, query]);

  const orderAgain = (r: Row) => {
    let n = 0;
    for (const k of r.items) {
      const { item, variant } = priced(menu, k);
      if (!item || item.soldOut) continue;
      dispatch({
        type: "add",
        qty: k.qty,
        line: {
          key: [item.id, variant?.id].filter(Boolean).join("|"),
          itemId: item.id,
          name: item.name,
          emoji: item.emoji,
          station: item.station,
          variant: variant?.label,
          modifiers: [],
          unitPrice: variant?.price ?? item.price,
        },
      });
      n += k.qty;
    }
    toast.success(`${n} item${n === 1 ? "" : "s"} from ${r.id} added to the order`, { action: { label: "Open terminal", onClick: () => router.push("/pos") } });
  };

  const act = (r: Row) => {
    if (r.status === "served") return orderAgain(r);
    advance(r.id);
    toast.success(r.status === "new" ? `${r.id} accepted, kitchen is cooking` : r.status === "preparing" ? `${r.id} is ready at the pass` : `${r.id} served`);
  };

  return (
    <section className={cn(CARD, "flex min-h-0 flex-1 flex-col p-4")}>
      <div className="flex items-center justify-between px-1 pb-2">
        <h2 className="text-[16px] font-semibold">Recent Orders</h2>
        <Link href="/kitchen" className="flex items-center gap-0.5 text-[12px] font-medium text-[#f26b2a] hover:underline">
          View all <ArrowUpRight className="size-3.5" />
        </Link>
      </div>

      <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 [scrollbar-width:thin]">
        {rows.map((r, n) => {
          const s = STATUS[r.status];
          const lines = r.items.map((k) => ({ k, ...priced(menu, k) }));
          return (
            <motion.article
              key={`${r.id}-${r.status}`}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-2xl bg-[#f7f7f9] p-3 dark:bg-white/[0.03]"
            >
              <div className="flex items-center gap-2.5">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br text-[12px] font-semibold text-white ring-2 ring-white dark:ring-white/10", TONES[n % TONES.length])}>
                  {initials(r.name)}
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold">{r.name}</span>
                    <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold tracking-wide", s.badge)}>{s.label}</span>
                  </div>
                  <span className="text-[11.5px] text-muted-foreground">
                    {agoLabel(r.ago)} · {TYPE[(r.where.split(" · ")[0].toLowerCase() as ServiceType)] ?? r.where.split(" · ")[0]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => act(r)}
                  className="h-8 shrink-0 rounded-full bg-gradient-to-b from-[#ff9a5c] to-[#f26b2a] px-3 text-[11.5px] font-semibold text-white shadow-[0_6px_14px_-6px_#f26b2a] hover:brightness-105 dark:bg-none dark:bg-[#e8601f] dark:shadow-none"
                >
                  {s.action}
                </button>
              </div>

              <ul className="mt-3 space-y-2">
                {lines.slice(0, 3).map(({ k, item, total }, i) => (
                  <li key={i} className="flex items-center gap-2.5">
                    <DishImage
                      id={item?.id ?? ""}
                      emoji={item?.emoji ?? "🍽️"}
                      alt={k.name}
                      className="size-9 shrink-0 rounded-[10px] bg-white dark:bg-white/[0.06]"
                      emojiClass="text-lg"
                    />
                    <div className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[12.5px] font-medium">{k.name}</span>
                      <span className="text-[11px] text-muted-foreground">{k.qty}x{k.detail ? ` · ${k.detail}` : ""}</span>
                    </div>
                    <span className="text-[12.5px] font-semibold tabular-nums">{total ? rs(total) : "—"}</span>
                  </li>
                ))}
                {lines.length > 3 && <li className="pl-12 text-[11px] text-muted-foreground">+{lines.length - 3} more item{lines.length - 3 > 1 ? "s" : ""}</li>}
              </ul>
            </motion.article>
          );
        })}
        {!rows.length && <p className="py-10 text-center text-sm text-muted-foreground">No order matches “{query}”.</p>}
      </div>
    </section>
  );
}
