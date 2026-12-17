"use client";

import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from "react";
import { onStorageKey, readJson, writeJson } from "@/lib/persist";
import { costRatioOf } from "@/lib/menu-sections";
import { menu as seed, type CategoryId, type MenuItem } from "@/lib/menu-data";

const round10 = (n: number) => Math.round(n / 10) * 10;

/**
 * New price after a % change: nearest Rs 5 under Rs 100, nearest Rs 10 above — and always at least
 * one step, so cheap items like a Rs 40 roti still move instead of rounding back to the old price.
 */
export function adjustedPrice(price: number, pct: number) {
  const step = price < 100 ? 5 : 10;
  let next = Math.round((price * (1 + pct / 100)) / step) * step;
  if (pct > 0 && next <= price) next = price + step;
  if (pct < 0 && next >= price) next = price - step;
  return Math.max(step, next);
}

/** Base selling price: the first (default) variant, or the item price. */
export const basePrice = (i: MenuItem) => i.variants?.[0]?.price ?? i.price;
export const costOf = (i: MenuItem) => i.cost ?? round10(basePrice(i) * costRatioOf(i.category));
export const marginOf = (i: MenuItem) => {
  const p = basePrice(i);
  return p ? (p - costOf(i)) / p : 0;
};

export interface Removed {
  item: MenuItem;
  index: number;
}

interface MenuState {
  items: MenuItem[];
  save: (item: MenuItem) => void;
  remove: (id: string) => void;
  /** delete several items; returns them with their places so the delete can be undone */
  removeMany: (ids: string[]) => Removed[];
  /** put deleted items back where they were */
  restore: (removed: Removed[]) => void;
  toggleSoldOut: (id: string) => void;
  togglePopular: (id: string) => void;
  /** raise (or lower) every price in a category by a percentage, rounded to Rs 10 */
  adjustPrices: (category: CategoryId | "all", pct: number) => number;
}

const Ctx = createContext<MenuState | null>(null);

/* The menu lives in one store shared by every screen (Items, the order screen, Menu) and is kept
   in the browser, so a dish added on Items is on the order screen straight away and stays there
   after a reload. Server renders and hydration start from the demo menu. */
const KEY = "spice-route:menu:v1";
// fill in estimated costs once so margins stay stable after price changes
const SEED: MenuItem[] = seed.map((i) => ({ ...i, cost: costOf(i) }));
let current: MenuItem[] | null = null;
const subs = new Set<() => void>();

function read(): MenuItem[] {
  if (current) return current;
  if (typeof window === "undefined") return SEED;
  const saved = readJson<MenuItem[]>(KEY);
  current = Array.isArray(saved) ? saved : SEED;
  return current;
}

function update(fn: (l: MenuItem[]) => MenuItem[]) {
  current = fn(read());
  writeJson(KEY, current);
  subs.forEach((s) => s());
}

function subscribe(cb: () => void) {
  subs.add(cb);
  // another tab saved a change: pick it up
  const off = onStorageKey(KEY, () => {
    current = null;
    cb();
  });
  return () => {
    subs.delete(cb);
    off();
  };
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const items = useSyncExternalStore(subscribe, read, () => SEED);

  const save = useCallback(
    (item: MenuItem) =>
      update((l) => {
        // keep `price` in step with the default variant so "from" prices and margins stay right
        const fixed = item.variants?.length ? { ...item, price: Math.min(...item.variants.map((v) => v.price)) } : { ...item, variants: undefined };
        // an edited item stays where it is; a new one goes first, so it shows up at the top of All menu and of its category
        return l.some((x) => x.id === item.id) ? l.map((x) => (x.id === item.id ? fixed : x)) : [fixed, ...l];
      }),
    [],
  );
  const remove = useCallback((id: string) => update((l) => l.filter((x) => x.id !== id)), []);
  const removeMany = useCallback(
    (ids: string[]) => {
      const gone = new Set(ids);
      const removed = items.flatMap((item, index) => (gone.has(item.id) ? [{ item, index }] : []));
      update((l) => l.filter((x) => !gone.has(x.id)));
      return removed;
    },
    [items],
  );
  const restore = useCallback(
    (removed: Removed[]) =>
      update((l) => {
        const next = l.filter((x) => !removed.some((r) => r.item.id === x.id));
        // original places, lowest first, so each insert lands where it was
        [...removed].sort((a, b) => a.index - b.index).forEach((r) => next.splice(Math.min(r.index, next.length), 0, r.item));
        return next;
      }),
    [],
  );
  const toggleSoldOut = useCallback((id: string) => update((l) => l.map((x) => (x.id === id ? { ...x, soldOut: !x.soldOut } : x))), []);
  const togglePopular = useCallback((id: string) => update((l) => l.map((x) => (x.id === id ? { ...x, popular: !x.popular } : x))), []);

  const adjustPrices = useCallback(
    (category: CategoryId | "all", pct: number) => {
      const hit = items.filter((i) => category === "all" || i.category === category);
      update((l) =>
        l.map((i) =>
          category !== "all" && i.category !== category
            ? i
            : {
                ...i,
                price: adjustedPrice(i.price, pct),
                variants: i.variants?.map((v) => ({ ...v, price: adjustedPrice(v.price, pct) })),
              },
        ),
      );
      return hit.length;
    },
    [items],
  );

  return <Ctx.Provider value={{ items, save, remove, removeMany, restore, toggleSoldOut, togglePopular, adjustPrices }}>{children}</Ctx.Provider>;
}

export function useMenu() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useMenu must be used inside <MenuProvider>");
  return ctx;
}
