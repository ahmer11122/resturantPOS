/*
 * The photo stat cards that open the Dashboard, Tables & floor, Kitchen, Expenses and Staff screens: one spec, kept here
 * so the five rows can't drift apart.
 *
 * A row: 4 across from 1280px (2 from 640px, 1 on phones), 16px apart, sharing the full content width, so each card is
 * the same size on every screen (297.5 x 140 at 1536px wide). A card: 140px tall, 23px corners, a soft drop shadow
 * with a hairline, padding 20px (24px on the left), a 38px figure, a 14px label 6px under it and a 13px line at the
 * bottom. The photo sits on the right at full height, faded into the white on its left.
 */

export const STAT_GRID = "grid gap-4 sm:grid-cols-2 xl:grid-cols-4";

export const STAT_CARD =
  "relative h-[140px] overflow-hidden rounded-[23px] bg-white text-left ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] dark:bg-card dark:shadow-none dark:ring-1 dark:ring-white/[0.07]";

/** Cards that filter the list below them: crisp hover cue, tactile press, keyboard ring, and active orange outline. */
export const STAT_CARD_BUTTON =
  "outline-none transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:ring-[#dcd4cc] active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-[#f26b2a]/50";
export const STAT_CARD_ON =
  "shadow-[0_6px_18px_-8px_rgba(234,88,12,0.35),0_0_0_2px_#ea580c] hover:shadow-[0_10px_24px_-10px_rgba(234,88,12,0.4),0_0_0_2px_#ea580c] dark:ring-2 dark:ring-[#ea580c]";

export const STAT_BODY = "relative z-10 flex h-full flex-col items-start p-5 pl-6";
export const STAT_VALUE = "text-[38px] leading-[38px] font-semibold tracking-[-0.03em] whitespace-nowrap tabular-nums";
export const STAT_LABEL = "mt-1.5 text-[14px] leading-5 font-medium tracking-[-0.005em] whitespace-nowrap text-[#71717a] dark:text-white/60";
export const STAT_FOOT = "mt-auto flex w-fit items-center text-[13px] leading-4 font-semibold tracking-[-0.005em] tabular-nums";

/** The bottom line's colour: green when the change is good, red when it is bad (amber for "keep an eye on it"). */
export const STAT_TONE = { good: "text-[#16a34a] dark:text-[#4ade80]", warn: "text-[#b45309] dark:text-[#fcd34d]", bad: "text-[#dc2626] dark:text-[#f87171]" } as const;
