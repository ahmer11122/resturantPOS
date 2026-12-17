/* Deals: several dishes sold together at one price (e.g. half Chicken Karahi, 2 naan, a 1.5 L drink,
   raita and salad for Rs 1,299). A deal is an ordinary menu item with a `deal` list, kept in a
   "Deals" section, so the POS, Items and bills treat it like any dish. The kitchen gets the dishes
   inside it, each at its own station. */

import type { DealPart, MenuItem } from "./menu-data";
import { addSection, getSections, sectionNamed, type MenuSection } from "./menu-sections";

export const DEALS_LABEL = "Deals";

/** The Deals section, made the first time a deal is saved. */
export function ensureDealsSection(): MenuSection {
  return (
    getSections().find((s) => s.custom && s.label.toLowerCase() === DEALS_LABEL.toLowerCase()) ??
    sectionNamed(DEALS_LABEL) ??
    addSection({ label: DEALS_LABEL, emoji: "🎁", foodType: "desi", station: "Kitchen", costRatio: 0.38, sizes: [], tint: "#ea580c", note: "A set of dishes at one price" })
  );
}

export interface ResolvedPart {
  part: DealPart;
  item: MenuItem;
  /** the size's label, if the dish has sizes */
  size?: string;
  /** price of one, bought on its own */
  unit: number;
}

/** A deal's parts with their dishes looked up (parts whose dish was deleted are left out). */
export function resolveParts(parts: DealPart[], menu: MenuItem[]): ResolvedPart[] {
  return parts.flatMap((part) => {
    const item = menu.find((m) => m.id === part.itemId);
    if (!item) return [];
    const v = part.variantId ? item.variants?.find((x) => x.id === part.variantId) : undefined;
    return [{ part, item, size: v?.label, unit: v?.price ?? item.price }];
  });
}

/** "½ Chicken Karahi" style names: the size first when it reads naturally, otherwise after the name. */
export function partName(r: Pick<ResolvedPart, "item" | "size">) {
  if (!r.size) return r.item.name;
  if (/^half$/i.test(r.size)) return `Half ${r.item.name}`;
  if (/^full$/i.test(r.size)) return `Full ${r.item.name}`;
  return `${r.item.name} (${r.size})`;
}

/** One line listing what is in a deal: "Half Chicken Karahi · 2 Plain Naan · Raita". */
export function dealSummary(parts: ResolvedPart[]) {
  return parts.map((r) => `${r.part.qty > 1 ? `${r.part.qty} ` : ""}${partName(r)}`).join(" · ");
}

/** What the dishes in a deal would cost bought one by one. */
export const dealWorth = (parts: ResolvedPart[]) => parts.reduce((a, r) => a + r.unit * r.part.qty, 0);
