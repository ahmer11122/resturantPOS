/* Shared column-count helper for dish grids on Items and the POS terminal. */

import { useEffect, useState } from "react";

/** Columns for a grid of this width (px), matching the @[600px] / @[780px] / @[1100px] classes. */
export const columnsFor = (width: number) => (width >= 1100 ? 5 : width >= 780 ? 4 : width >= 600 ? 3 : 2);

/** How many rows a compact grid preview represents. */
export const ROWS_SHOWN = 2;

/**
 * Returns every matching dish from the server menu without filtering against static seed IDs.
 */
export function visibleDishes<T extends { id: string }>(matches: T[], _columns: number): T[] {
  void _columns;
  return matches;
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
