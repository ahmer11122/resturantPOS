/* Pricing helpers shared by the terminal grid, its add-to-cart form and the dashboard. */

import type { MenuItem } from "./menu-data";
import { DISH_DEAL, dealPrice } from "./dish-media";

/** The menu item with any running offer already applied to its prices. */
export function withDeal(item: MenuItem): MenuItem {
  const pct = DISH_DEAL[item.id];
  if (!pct) return item;
  return { ...item, price: dealPrice(item.price, pct), variants: item.variants?.map((v) => ({ ...v, price: dealPrice(v.price, pct) })) };
}

/** Defaults for a one-tap add: first option of every single-choice group (Medium for spice). */
export function defaultMods(item: MenuItem) {
  return (item.modifiers ?? [])
    .filter((g) => g.type === "single")
    .map((g) => g.options[g.id === "spice" ? 1 : 0]);
}
