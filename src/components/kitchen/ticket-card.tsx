"use client";

import { motion } from "motion/react";
import { AlertTriangle, ChefHat, Flame, HandPlatter, Printer } from "lucide-react";
import { useKitchen, type LiveTicket } from "@/components/dashboard/kitchen-store";
import type { Station } from "@/lib/pos-data";
import { mmss } from "@/lib/format";
import { useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import { KEY, PAPER, PAPER_SHADOW, clock, formatTicketTime, formatTicketTimeTitle, useOpenedAt } from "./kot-paper";

type Urgency = "ok" | "warn" | "late" | "ready";

/** Late and amber come from Settings › Kitchen (target and warning minutes). */
function urgency(t: LiveTicket, lateSec: number, warnSec: number): Urgency {
  if (t.status === "ready") return "ready";
  if (t.timerSec > lateSec) return "late";
  if (t.timerSec > warnSec) return "warn";
  return "ok";
}

/** Ink for the TIMER figure. */
const INK: Record<Urgency, string> = { ok: "#15803d", warn: "#b45309", late: "#dc2626", ready: "#15803d" };
/** The same inks lifted for the dark sheet. */
const INK_DARK: Record<Urgency, string> = { ok: "dark:!text-[#4ade80]", warn: "dark:!text-[#fbbf24]", late: "dark:!text-[#f87171]", ready: "dark:!text-[#4ade80]" };

/** "TABLE 7 · DINE-IN", "TAKEAWAY · HAMZA", "FOODPANDA · DELIVERY". */
function placeOf(t: LiveTicket) {
  const [, rest = ""] = t.source.split(" · ");
  if (t.type === "dine-in") return `${/^T\d+$/.test(rest) ? `TABLE ${rest.slice(1)}` : rest ? `TABLE ${rest}` : "TABLE"} · DINE-IN`.toUpperCase();
  if (t.type === "delivery") return `${rest || "ONLINE"} · DELIVERY`.toUpperCase();
  return `TAKEAWAY${rest ? ` · ${rest}` : ""}`.toUpperCase();
}

interface Props {
  ticket: LiveTicket;
  station: Station | "All";
  isNew: boolean;
  /** kitchen clock (seconds since the screen opened), to print the time the ticket came in */
  now: number;
  onAdvance: () => void;
  onReprint?: () => void;
}

/** A kitchen ticket printed like a KOT: the whole order moves on with the key below. */
export function TicketCard({ ticket: t, station, isNew, now, onAdvance, onReprint }: Props) {
  const opened = useOpenedAt();
  const { lateSec, warnSec } = useKitchen();
  const settings = useSettings();
  const brandHeader = `${settings.name?.trim() || "Kitchen"} · KOT`.toUpperCase();
  const isVoid = t.kind === "void_kot" || /-x\d+$/.test(t.id);
  const displayNo = t.ticketNo ?? t.id;
  const u = isVoid ? "late" : urgency(t, lateSec, warnSec);
  const visible = t.items.map((it, i) => ({ it, i })).filter(({ it }) => station === "All" || it.station === station);
  const placed = opened ? clock(opened + (now - t.elapsed - t.waitingSec) * 1000) : "--:--";
  const notes = visible.flatMap(({ it }) => (it.note ? [it.note] : []));
  const stamp = isVoid
    ? { text: "VOID KOT", cls: "border-[#dc2626] bg-[#dc2626]/10 text-[#dc2626] dark:border-[#f87171] dark:text-[#f87171]" }
    : u === "late"
      ? { text: "LATE", cls: "border-[#dc2626] text-[#dc2626] dark:border-[#f87171] dark:text-[#f87171]" }
      : u === "ready"
        ? { text: "READY", cls: "border-[#16a34a] text-[#16a34a] dark:border-[#4ade80] dark:text-[#4ade80]" }
        : null;

  return (
    <motion.article
      layout
      layoutId={t.id}
      initial={{ opacity: 0, y: -14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 380, damping: 34 }}
      className="flex shrink-0 snap-start flex-col"
    >
      <div
        className={cn(
          "relative flex flex-1 flex-col px-4 pt-[22px] pb-[24px] font-ticket text-kot-ink ring-1 ring-[#e8e1d9]/70 dark:ring-white/[0.06]",
          PAPER_SHADOW,
          isVoid && "ring-2 ring-[#dc2626] ring-inset",
        )}
        style={PAPER}
        aria-label={`${isVoid ? "Void KOT" : "Ticket"} ${displayNo}${!isVoid && u === "late" ? ", running late" : ""}`}
      >
        {onReprint && (
          <button
            type="button"
            onClick={onReprint}
            aria-label={`Reprint KOT ${displayNo}`}
            title="Reprint KOT"
            className="absolute top-3 left-3 grid size-6 place-items-center rounded text-kot-faint transition-colors hover:bg-black/5 hover:text-kot-ink dark:hover:bg-white/10"
          >
            <Printer className="size-3.5" />
          </button>
        )}
        {isVoid ? (
          <span className="absolute top-3 right-3 rounded bg-[#dc2626] px-1.5 py-0.5 font-sans text-[10px] font-bold tracking-[0.08em] text-white">VOID</span>
        ) : (
          isNew && <span className="absolute top-3 right-3 rounded bg-[#ea580c] px-1.5 py-0.5 font-sans text-[10px] font-bold tracking-[0.08em] text-white">NEW</span>
        )}
        <span className={cn("text-center text-[10.5px] tracking-[0.12em]", isVoid ? "font-bold text-[#dc2626] dark:text-[#f87171]" : "text-kot-faint")}>
          {isVoid ? "VOID / CANCEL KOT" : brandHeader}
        </span>
        <span className={cn("mt-0.5 text-center text-[22px] leading-tight font-bold", isVoid && "text-[#dc2626] dark:text-[#f87171]")}>{displayNo}</span>
        <span className="mt-0.5 truncate text-center text-[12px] font-bold">{placeOf(t)}</span>
        <span className="mt-0.5 text-center text-[10.5px] text-kot-faint tabular-nums">
          {placed} · {t.items.reduce((a, i) => a + i.qty, 0)} ITEMS
        </span>
        {stamp && (
          <span className="mt-2 text-center">
            <span className={cn("inline-block -rotate-6 rounded-md border-2 px-1.5 py-px text-[14px] font-bold tracking-[0.1em] opacity-90", stamp.cls)}>{stamp.text}</span>
          </span>
        )}
        {t.claimedByName && !isVoid && (
          <span className="mt-2 text-center">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#231d19]/8 px-2 py-0.5 font-sans text-[11px] font-medium text-kot-ink dark:bg-white/10">
              <HandPlatter className="size-3 shrink-0" /> Picked by {t.claimedByName}
            </span>
          </span>
        )}

        <span className="-mx-0.5 my-2.5 border-t-[1.5px] border-dashed border-kot-rule" />
        <ul className="-mx-1.5">
          {visible.map(({ it, i }) => (
            <li key={i}>
              <div className="grid w-full grid-cols-[26px_minmax(0,1fr)_auto] items-start gap-x-1 px-1.5 py-[5px] text-left text-[13px] leading-[1.35]">
                <b className="font-bold">{it.qty}×</b>
                <span className="break-words">
                  {it.name.toUpperCase()}
                  {it.detail && <small className="block text-[11px] text-kot-faint">{it.detail}</small>}
                </span>
                {station === "All" && <span className="pt-px text-[9.5px] tracking-[0.08em] text-[#a8a29e] dark:text-kot-faint">{it.station.toUpperCase()}</span>}
              </div>
            </li>
          ))}
        </ul>
        {notes.map((n) => (
          <span key={n} className="mt-1.5 text-center">
            <span className="bg-[#fde68a] px-1 text-[11px] font-bold dark:bg-[#fcd34d]/20 dark:text-[#fcd34d]">NOTE: {n.toUpperCase()}</span>
          </span>
        ))}
        {visible.length < t.items.length && <span className="mt-1.5 text-center text-[10.5px] text-[#a8a29e] dark:text-kot-faint">+ {t.items.length - visible.length} FOR OTHER STATIONS</span>}

        {/* totals sit on the bottom so tickets side by side line up */}
        <span className="flex-1" />
        <span className="-mx-0.5 my-2.5 border-t-[1.5px] border-dashed border-kot-rule" />
        <span className="flex items-baseline justify-between text-[12px]">
          {u === "ready" ? "AT THE PASS" : "TIMER"}
          <b
            title={formatTicketTimeTitle(u === "ready" ? t.waitingSec : t.timerSec)}
            className={cn("text-[17px] font-bold whitespace-nowrap tabular-nums", INK_DARK[u])}
            style={{ color: INK[u] }}
          >
            {formatTicketTime(u === "ready" ? t.waitingSec : t.timerSec)}
          </b>
        </span>
        <span className="mt-[3px] flex items-baseline justify-between text-[11px] text-kot-faint">
          {u === "ready" ? "COOKED IN" : "TARGET"}
          <span className="tabular-nums">{u === "ready" ? mmss(t.cookSec) : mmss(lateSec)}</span>
        </span>
      </div>

      <div className="mt-2.5">
        {isVoid ? (
          <button type="button" onClick={onAdvance} className={cn(KEY, "bg-[#dc2626] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#b91c1c] active:scale-[0.97]")}>
            <AlertTriangle className="size-[15px]" strokeWidth={2.2} /> Acknowledge void
          </button>
        ) : (
          <>
            {t.status === "new" && (
              <button type="button" onClick={onAdvance} className={cn(KEY, "bg-[#ea580c] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#c2410c] active:scale-[0.97]")}>
                <Flame className="size-[15px]" strokeWidth={2.2} /> Start cooking
              </button>
            )}
            {t.status === "preparing" && (
              <button type="button" onClick={onAdvance} className={cn(KEY, "bg-[#1c1917] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#292524] active:scale-[0.97] dark:bg-[#292524] dark:hover:bg-[#3f3a36]")}>
                <ChefHat className="size-[15px]" strokeWidth={2.2} /> Mark ready
              </button>
            )}
            {t.status === "ready" && (
              <button type="button" onClick={onAdvance} className={cn(KEY, "bg-[#16a34a] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-[#15803d] active:scale-[0.97]")}>
                <HandPlatter className="size-[15px]" strokeWidth={2.2} /> Serve · send to waiter
              </button>
            )}
          </>
        )}
      </div>
    </motion.article>
  );
}
