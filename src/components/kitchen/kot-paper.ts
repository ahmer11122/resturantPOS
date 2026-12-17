/* Shared look for printed kitchen tickets (KOT): the paper, the time of day a ticket came in,
   and the rail they hang from. Used on the Overview's Live orders and on the Kitchen display. */

import { useSyncExternalStore, type CSSProperties } from "react";

/** Off-white thermal paper with a faint grain, the shadow of the rail on top, and a torn bottom edge. */
export const PAPER: CSSProperties = {
  backgroundColor: "var(--kot-paper)",
  backgroundImage:
    "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .05 0'/></filter><rect width='120' height='120' filter='url(%23n)'/></svg>\"), linear-gradient(180deg, rgba(0,0,0,.07), rgba(0,0,0,0) 22px)",
  WebkitMask:
    "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom/10px 6px repeat-x, linear-gradient(#000 0 0) top/100% calc(100% - 6px) no-repeat",
  mask: "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom/10px 6px repeat-x, linear-gradient(#000 0 0) top/100% calc(100% - 6px) no-repeat",
};

/** The steel pass rail (a bar; tickets tuck under it). */
export const RAIL =
  "relative h-6 rounded-md bg-[linear-gradient(180deg,#f4f4f5_0%,#d4d4d8_45%,#a1a1aa_55%,#e4e4e7_100%)] shadow-[0_6px_10px_-6px_rgba(0,0,0,0.45),inset_0_1px_0_#fff] after:absolute after:inset-x-2.5 after:top-[11px] after:h-0.5 after:rounded-sm after:bg-black/20 dark:bg-none dark:bg-[#3a3532] dark:shadow-[0_6px_10px_-6px_rgba(0,0,0,0.6)] dark:after:bg-black/35";

/** Chunky key-like action button under a ticket. */
export const KEY =
  "flex h-10 w-full items-center justify-center gap-[7px] rounded-[11px] text-[12.5px] font-bold text-white shadow-[0_3px_0_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.18)] transition-[transform,background-color] active:translate-y-[2px] active:shadow-[0_1px_0_rgba(0,0,0,0.25)]";

/** When this screen opened, on the client only (the server renders "--:--" so hydration matches). */
const OPENED_AT = typeof window === "undefined" ? 0 : Date.now();
const noSubscribe = () => () => {};
export const useOpenedAt = () => useSyncExternalStore(noSubscribe, () => OPENED_AT, () => 0);

/** "8:32 PM" */
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toUpperCase();
