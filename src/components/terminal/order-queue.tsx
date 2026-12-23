"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, BellRing, ChevronRight, Eye, EyeOff, Timer } from "lucide-react";
import { useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import { cn } from "@/lib/utils";

const TYPE_LABEL = { "dine-in": "Dine in", takeaway: "Takeaway", delivery: "Delivery" } as const;

/** "Dine-in · T7" → { title: "Table T7", tag: "Dine in" }; "Takeaway · Hamza" → { title: "Hamza", tag: "Takeaway" } */
function describe(t: LiveTicket) {
  const who = t.source.split("·").pop()?.trim() ?? t.source;
  if (t.type === "dine-in") return { title: `Table ${who}`, tag: "Dine in" };
  return { title: who, tag: TYPE_LABEL[t.type] };
}

function ProgressRing({ pct, tone }: { pct: number; tone: "brand" | "green" | "muted" }) {
  const r = 12;
  const c = 2 * Math.PI * r;
  const color = tone === "green" ? "#16a34a" : tone === "brand" ? "#f26b2a" : "#a8a29e";
  return (
    <span className="relative grid size-8 shrink-0 place-items-center">
      <svg viewBox="0 0 32 32" className="absolute inset-0 -rotate-90">
        <circle cx="16" cy="16" r={r} fill="none" stroke="currentColor" strokeWidth="3" className="text-muted" />
        <motion.circle
          cx="16"
          cy="16"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - pct / 100) }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        />
      </svg>
      <span className="text-[9.5px] font-semibold tabular-nums" style={{ color }}>
        {pct}
      </span>
    </span>
  );
}

function QueueCard({
  t,
  avgPrepSec,
  onServe,
}: {
  t: LiveTicket;
  avgPrepSec: number | null;
  onServe: () => void;
}) {
  const { title, tag } = describe(t);
  const items = t.items.reduce((a, i) => a + i.qty, 0);
  const ready = t.status === "ready";
  const queued = t.status === "new";
  const hasRealAvg = avgPrepSec !== null && avgPrepSec > 0;
  const pct = ready
    ? 100
    : queued
      ? 0
      : hasRealAvg
        ? Math.min(95, Math.max(5, Math.round((t.elapsed / avgPrepSec) * 100)))
        : null;
  const mins = Math.floor(t.elapsed / 60);

  return (
    <motion.article
      layout
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      className={cn(
        "relative w-[248px] shrink-0 overflow-hidden rounded-2xl border bg-card p-3.5 shadow-[0_1px_2px_rgba(30,15,5,0.04)]",
        ready
          ? "bg-[linear-gradient(135deg,rgba(22,163,74,0.10),transparent_55%)]"
          : "bg-[linear-gradient(135deg,rgba(242,107,42,0.10),transparent_55%)]",
        t.late && "ring-1 ring-red-500/40",
      )}
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className={cn("font-medium tabular-nums", ready ? "text-green-600" : "text-[#e2541b]")}>{t.id}</span>
        <span className="text-muted-foreground">{tag}</span>
      </div>
      <h3 className="mt-2 truncate text-[14px] font-semibold">{title}</h3>
      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
        <Timer className="size-3" /> {mins < 1 ? "Just now" : `${mins} min ago`}
        {t.late && <span className="font-medium text-red-600"> · running late</span>}
      </p>

      <div className="mt-3 flex items-center gap-2 rounded-full border bg-background p-1 pr-1">
        {ready ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-green-600/10 text-green-600">
            <BellRing className="size-3.5" />
          </span>
        ) : pct === null ? (
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#f26b2a]/10 text-[#e2541b]">
            <Timer className="size-3.5" />
          </span>
        ) : (
          <ProgressRing pct={pct} tone={queued ? "muted" : "brand"} />
        )}
        {ready ? (
          <button
            type="button"
            onClick={onServe}
            className="min-h-[36px] px-1 text-[12px] font-medium text-green-600 transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:underline active:scale-[0.97]"
          >
            Serve now
          </button>
        ) : (
          <span className={cn("min-w-0 truncate text-[12px] font-medium", queued ? "text-muted-foreground" : "text-[#e2541b]")}>
            {queued ? "In queue" : pct === null ? "Not enough data" : "On cooking"}
          </span>
        )}
        <Link
          href="/kitchen"
          className="ml-auto flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11.5px] text-muted-foreground tabular-nums transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.97]"
        >
          {items} items <ArrowUpRight className="size-3" />
        </Link>
      </div>
    </motion.article>
  );
}

export function OrderQueue({ query, open, onToggle }: { query: string; open: boolean; onToggle: () => void }) {
  const { tickets, realAvgPrepSec, advance } = useKitchen();
  const q = query.trim().toLowerCase();
  const list = q
    ? tickets.filter((t) => `${t.id} ${t.source} ${t.items.map((i) => i.name).join(" ")}`.toLowerCase().includes(q))
    : tickets;
  // ready plates first (they are waiting at the pass), then oldest first
  const sorted = [...list].sort((a, b) => Number(b.status === "ready") - Number(a.status === "ready") || b.elapsed - a.elapsed);

  return (
    <section aria-labelledby="queue-title">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="queue-title" className="text-[17px] font-semibold tracking-tight">
          Order Queues
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggle}
            aria-label={open ? "Hide order queue" : "Show order queue"}
            className="grid size-9 place-items-center rounded-full border text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {open ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          </button>
          <Link href="/kitchen" className="flex h-9 items-center gap-1 rounded-full border px-3.5 text-[12.5px] font-medium hover:bg-muted">
            View All <ChevronRight className="size-3.5" />
          </Link>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="flex gap-3 overflow-x-auto rounded-[22px] bg-muted/70 p-2.5 [scrollbar-width:thin]">
              <AnimatePresence mode="popLayout">
                {sorted.map((t) => (
                  <QueueCard key={t.id} t={t} avgPrepSec={realAvgPrepSec} onServe={() => advance(t.id)} />
                ))}
              </AnimatePresence>
              {!sorted.length && (
                <p className="w-full py-8 text-center text-[13px] text-muted-foreground">
                  {q ? "No orders match your search." : "Kitchen is clear — no open orders."}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
