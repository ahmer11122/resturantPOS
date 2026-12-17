/* One column rule for the dish grids on Items and on the POS terminal, so both show the same
   dishes: the grids use these container-query breakpoints, and this hook reads the same
   container's width to know how many cards make up "the first two rows". */

import { useEffect, useState } from "react";
import { menu as seedMenu } from "./menu-data";

/** Columns for a grid of this width (px), matching the @[600px] / @[780px] / @[1100px] classes. */
export const columnsFor = (width: number) => (width >= 1100 ? 5 : width >= 780 ? 4 : width >= 600 ? 3 : 2);

/** How many of the original menu's dishes each grid shows: its first two rows. */
export const ROWS_SHOWN = 2;

const SEED_IDS = new Set(seedMenu.map((i) => i.id));

/**
 * The dishes a grid shows: the first two rows of the original menu, plus EVERY dish added since.
 * Adding a dish therefore never pushes another one out of view, however many are added, and
 * Items and the order screen use the same rule so both show the same dishes.
 */
export function visibleDishes<T extends { id: string }>(matches: T[], columns: number): T[] {
  const base = new Set(matches.filter((i) => SEED_IDS.has(i.id)).slice(0, columns * ROWS_SHOWN).map((i) => i.id));
  return matches.filter((i) => !SEED_IDS.has(i.id) || base.has(i.id));
}

/**
 * Columns of the dish grid inside an `@container` element. Pass the returned ref to that element.
 * Starts at 5 (wide screens) until the element has been measured.
 */
export function useContainerColumns<T extends HTMLElement = HTMLDivElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [columns, setColumns] = useState(5);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setColumns(columnsFor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, columns] as const;
}
