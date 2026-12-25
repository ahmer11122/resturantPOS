/* Shared look for printed kitchen tickets (KOT): the paper, the time of day a ticket came in,
   and the rail they hang from. Used on the Overview's Live orders and on the Kitchen display. */

import { useSyncExternalStore, type CSSProperties } from "react";
import { mmss } from "@/lib/format";

/** Clean warm thermal paper with a subtle tactile grain and a serrated bottom edge (no heavy dark cast shadow on top). */
export const PAPER: CSSProperties = {
  backgroundColor: "var(--kot-paper)",
  backgroundImage:
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .035 0'/></filter><rect width='120' height='120' filter='url(%23n)'/></svg>\")",
  WebkitMask:
    "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom/10px 6px repeat-x, linear-gradient(#000 0 0) top/100% calc(100% - 6px) no-repeat",
  mask: "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom/10px 6px repeat-x, linear-gradient(#000 0 0) top/100% calc(100% - 6px) no-repeat",
};

export type TicketTone = "ok" | "warn" | "late" | "ready" | "void";

const PAPER_BG: Record<TicketTone, string> = {
  ok: "var(--kot-paper)",
  warn: "var(--kot-paper-warn)",
  late: "var(--kot-paper-late)",
  void: "var(--kot-paper-late)",
  ready: "var(--kot-paper-ready)",
};

/** Returns thermal paper style with a clear color shift when a ticket runs late or enters warning time. */
export function paperStyleFor(tone: TicketTone): CSSProperties {
  return {
    ...PAPER,
    backgroundColor: PAPER_BG[tone],
  };
}

/** Soft two-layer shadow for thermal tickets so they float cleanly without a muddy black edge. */
export const PAPER_SHADOW =
  "drop-shadow-[0_1px_2px_rgba(43,29,22,0.06)] drop-shadow-[0_8px_16px_rgba(43,29,22,0.06)] dark:drop-shadow-[0_2px_4px_rgba(0,0,0,0.3)] dark:drop-shadow-[0_10px_18px_rgba(0,0,0,0.32)]";

/** Sleek architectural warm-stone anodized pass rail (no harsh dark chrome shadow). */
export const RAIL =
  "relative h-3.5 rounded-full bg-[linear-gradient(180deg,#fbf9f6_0%,#f1ebe4_58%,#e7dfd6_100%)] ring-1 ring-[#e4dcd3] shadow-[0_2px_6px_-2px_rgba(43,29,22,0.08),inset_0_1px_0_rgba(255,255,255,0.95)] after:absolute after:inset-x-4 after:top-1/2 after:h-px after:-translate-y-1/2 after:rounded-full after:bg-[#cbc0b4]/60 dark:bg-[linear-gradient(180deg,#3a3430_0%,#2f2a27_100%)] dark:ring-white/[0.08] dark:shadow-[0_2px_8px_-2px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] dark:after:bg-white/[0.08]";

/** Clean composite-only tactile action button under a ticket. */
export const KEY =
  "flex h-10 w-full items-center justify-center gap-[7px] rounded-[11px] text-[12.5px] font-semibold text-white shadow-[0_1px_2px_rgba(28,25,23,0.12),inset_0_1px_0_rgba(255,255,255,0.16)] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]";

/** Compact readable elapsed time: `14:22` under an hour, `4h 12m` under a day, `2d 13h` over 24h. */
export function formatTicketTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 3600) return mmss(s);
  if (s < 86_400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  return `${d}d ${h}h`;
}

/** Exact human-readable elapsed readout for hover tooltips. */
export function formatTicketTimeTitle(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m elapsed`;
  return `${m}m ${String(rem).padStart(2, "0")}s elapsed`;
}

/** When this screen opened, on the client only (the server renders "--:--" so hydration matches). */
const OPENED_AT = typeof window === "undefined" ? 0 : Date.now();
const noSubscribe = () => () => {};
export const useOpenedAt = () => useSyncExternalStore(noSubscribe, () => OPENED_AT, () => 0);

/** "8:32 PM" */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toUpperCase();
