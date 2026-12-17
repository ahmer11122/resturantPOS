/*
 * One look for every search box in the POS, taken from the Menu screen's "Search items":
 * white, fully rounded, a thin #e4e4e7 border, a grey icon and placeholder, orange when focused.
 * Height is left to each screen so the box lines up with the buttons beside it.
 */

/** A label that holds the icon and the input side by side. */
export const SEARCH_BOX =
  "flex min-w-0 items-center gap-2.5 rounded-full border border-[#e4e4e7] bg-white px-4 transition-[border-color,box-shadow] focus-within:border-[#ea580c] focus-within:ring-4 focus-within:ring-[#ea580c]/10 dark:border-white/10 dark:bg-card";
/** The magnifier inside SEARCH_BOX. */
export const SEARCH_ICON = "size-4 shrink-0 text-[#a1a1aa]";
/** The input inside SEARCH_BOX. */
export const SEARCH_INPUT = "h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-[#a1a1aa]";

/** For boxes where the input itself carries the border and the icon sits on top of it. */
export const SEARCH_FIELD =
  "w-full rounded-full border border-[#e4e4e7] bg-white pl-[43px] text-[13.5px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-[#a1a1aa] focus:border-[#ea580c] focus:ring-4 focus:ring-[#ea580c]/10 dark:border-white/10 dark:bg-card";
/** The magnifier placed over SEARCH_FIELD, 17px in, like SEARCH_BOX's (1px border + 16px padding). */
export const SEARCH_FIELD_ICON = "pointer-events-none absolute top-1/2 left-[17px] size-4 -translate-y-1/2 text-[#a1a1aa]";
