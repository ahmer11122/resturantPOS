/*
 * Stock on hand for the Stock screen: what each ingredient has, its par level, how fast the kitchen
 * uses it and when its supplier next delivers. Figures are the Gulberg branch on a normal weekday and
 * scale with the branch picked in the top bar. Replace with live counts when the Stock tables exist.
 */
import { INGREDIENTS, SUPPLIER_BY_ID, SUPPLIERS, type Unit } from "@/lib/inventory-data";

export { SUPPLIERS };

/** A storage area: one of the built-in ones, or one the manager made. */
export type Loc = string;
export const LOCS: Loc[] = ["Cold room", "Freezer", "Produce rack", "Dry store", "Drinks"];
export type Status = "out" | "expired" | "low" | "ok" | "over";

type Raw = { on: number; par: number; daily: number; loc: Loc; exp?: number; varPct: number; counted: string };

const RAW: Record<string, Raw> = {
  chicken: { on: 18, par: 60, daily: 42, loc: "Cold room", exp: 2, varPct: -3.8, counted: "Today 8:10 AM" },
  mutton: { on: 22, par: 30, daily: 14, loc: "Cold room", exp: 3, varPct: -1.2, counted: "Today 8:10 AM" },
  beef: { on: 31, par: 35, daily: 16, loc: "Cold room", exp: 3, varPct: 0.6, counted: "Today 8:10 AM" },
  fish: { on: 3.5, par: 12, daily: 4.2, loc: "Freezer", exp: 20, varPct: -6.1, counted: "Yesterday" },
  rice: { on: 86, par: 120, daily: 18, loc: "Dry store", varPct: -0.4, counted: "Mon 7 Dec" },
  flour: { on: 140, par: 150, daily: 38, loc: "Dry store", varPct: -2.2, counted: "Mon 7 Dec" },
  oil: { on: 24, par: 60, daily: 9.5, loc: "Dry store", varPct: -4.4, counted: "Mon 7 Dec" },
  ghee: { on: 9, par: 25, daily: 4.6, loc: "Dry store", varPct: -1.9, counted: "Mon 7 Dec" },
  spices: { on: 7.2, par: 10, daily: 1.1, loc: "Dry store", varPct: 0.3, counted: "Mon 7 Dec" },
  lentils: { on: 0, par: 20, daily: 3.4, loc: "Dry store", varPct: 0, counted: "Mon 7 Dec" },
  sugar: { on: 38, par: 30, daily: 3, loc: "Dry store", varPct: 0.2, counted: "Mon 7 Dec" },
  tea: { on: 4.1, par: 5, daily: 0.4, loc: "Dry store", varPct: -0.8, counted: "Mon 7 Dec" },
  cheese: { on: 2.4, par: 8, daily: 1.9, loc: "Cold room", exp: 6, varPct: -2.6, counted: "Today 8:10 AM" },
  yoghurt: { on: 26, par: 40, daily: 21, loc: "Cold room", exp: 0, varPct: -1.4, counted: "Today 8:10 AM" },
  milk: { on: 52, par: 60, daily: 34, loc: "Cold room", exp: 1, varPct: -0.9, counted: "Today 8:10 AM" },
  cream: { on: 6, par: 10, daily: 3.9, loc: "Cold room", exp: 2, varPct: -2.1, counted: "Today 8:10 AM" },
  tomatoes: { on: 34, par: 50, daily: 31, loc: "Produce rack", exp: 2, varPct: -5.2, counted: "Today 8:25 AM" },
  onions: { on: 58, par: 40, daily: 12, loc: "Produce rack", varPct: -1.1, counted: "Today 8:25 AM" },
  "ginger-garlic": { on: 5.2, par: 8, daily: 2.4, loc: "Produce rack", exp: 4, varPct: -0.7, counted: "Today 8:25 AM" },
  chillies: { on: 3.1, par: 5, daily: 1.8, loc: "Produce rack", exp: 2, varPct: -3.0, counted: "Today 8:25 AM" },
  potatoes: { on: 55, par: 50, daily: 14, loc: "Produce rack", varPct: 0.4, counted: "Today 8:25 AM" },
  "lemon-mint": { on: 1.2, par: 3, daily: 0.9, loc: "Produce rack", exp: 0, varPct: -1.8, counted: "Today 8:25 AM" },
  buns: { on: 64, par: 150, daily: 110, loc: "Dry store", exp: 1, varPct: -1.0, counted: "Today 8:10 AM" },
  cans: { on: 410, par: 480, daily: 95, loc: "Drinks", varPct: -0.5, counted: "Sun 6 Dec" },
  water: { on: 120, par: 240, daily: 70, loc: "Drinks", varPct: 0, counted: "Sun 6 Dec" },
  boxes: { on: 860, par: 1500, daily: 380, loc: "Dry store", varPct: -0.3, counted: "Sun 6 Dec" },
};

/** Days until each supplier's next drop, and the cut-off to order for it. */
export const DELIVERY: Record<string, { inDays: number; when: string; cutoff: string }> = {
  poultry: { inDays: 1, when: "Tomorrow 7 AM", cutoff: "Order by 6 PM today" },
  meat: { inDays: 1, when: "Thu 8 AM", cutoff: "Order by 5 PM today" },
  sabzi: { inDays: 1, when: "Tomorrow 6 AM", cutoff: "Order by 9 PM today" },
  dairy: { inDays: 1, when: "Tomorrow 6:30 AM", cutoff: "Order by 8 PM today" },
  metro: { inDays: 3, when: "Sat 12 Dec", cutoff: "Order by Fri 4 PM" },
  drinks: { inDays: 5, when: "Mon 14 Dec", cutoff: "Order by Sat 2 PM" },
  pack: { inDays: 9, when: "Fri 18 Dec", cutoff: "Order by Wed 16 Dec" },
};

/** A supplier the manager added from the Add stock form (kept for this session only). */
export type CustomSupplier = { id: string; name: string; phone: string; every: number };
const EXTRA_SUPPLIERS = new Map<string, CustomSupplier>();

/** Adds a supplier so items, the order list and the delivery lookups can all find it. */
export function registerSupplier(n: { name: string; phone: string; every: number }): CustomSupplier {
  const s: CustomSupplier = { id: `sup-${EXTRA_SUPPLIERS.size + 1}`, ...n };
  EXTRA_SUPPLIERS.set(s.id, s);
  DELIVERY[s.id] = {
    inDays: s.every,
    when: s.every <= 1 ? "Tomorrow" : `In ${s.every} days`,
    cutoff: s.every <= 1 ? "Order by this evening" : `Order a day before`,
  };
  return s;
}

export const supplierName = (id: string) => SUPPLIER_BY_ID.get(id)?.name ?? EXTRA_SUPPLIERS.get(id)?.name ?? "Supplier";

export type StockItem = {
  id: string;
  name: string;
  /** kg, L, pcs, or a unit the manager made */
  unit: string;
  cost: number;
  supplierId: string;
  supplier: string;
  loc: Loc;
  on: number;
  par: number;
  daily: number;
  exp?: number;
  varPct: number;
  counted: string;
  /** days the stock lasts at today's pace */
  days: number;
  status: Status;
  /** runs out before the supplier's next drop */
  short: boolean;
  orderQty: number;
  value: number;
  /** last 7 days of use, oldest first */
  use7: number[];
  /** only on items added from the Add stock form */
  sku?: string;
  category?: string;
};

/** The system-issued code for the n-th item ever created (1-based). Fixed for the life of the item. */
export const skuOf = (n: number) => `STK-${String(n).padStart(4, "0")}`;

export const CATEGORIES = ["Meat & poultry", "Seafood", "Dairy & eggs", "Vegetables & herbs", "Grains, flour & pulses", "Spices & oils", "Beverages", "Bakery", "Packaging", "Cleaning & other"];

/** What the Add stock form collects for a new stock item. */
export type NewStockItem = {
  name: string;
  sku: string;
  category: string;
  unit: string;
  loc: Loc;
  opening: number;
  min: number;
  max: number;
  reorder: number;
  /** Rs per stock unit */
  packCost: number;
  supplierId: string;
  track: boolean;
  shelfDays: number;
};

function fromNew(item: NewStockItem, i: number, more: number): StockItem {
  const n = { ...item, opening: item.opening + more };
  const status: Status = n.opening <= 0 ? "out" : n.track && n.shelfDays <= 0 ? "expired" : n.opening <= n.reorder ? "low" : n.opening > n.max ? "over" : "ok";
  const cost = n.packCost;
  const step = n.unit === "pcs" ? 1 : 0.5;
  return {
    id: `new-${i}`,
    name: n.name,
    unit: n.unit,
    cost,
    supplierId: n.supplierId,
    supplier: supplierName(n.supplierId),
    loc: n.loc,
    on: n.opening,
    par: n.max,
    daily: 0,
    exp: n.track ? n.shelfDays : undefined,
    varPct: 0,
    counted: "Just added",
    days: 99,
    status,
    short: false,
    orderQty: n.opening <= n.reorder ? Math.max(step, Math.ceil((n.max - n.opening) / step) * step) : 0,
    value: n.opening * cost,
    use7: [0, 0, 0, 0, 0, 0, 0],
    sku: n.sku,
    category: n.category,
  };
}

/** What the manager can change on an existing item. SKU stays as issued. */
export type ItemEdit = {
  name: string;
  unit?: string;
  category?: string;
  loc: string;
  supplierId: string;
  cost: number;
  par: number;
  min?: number;
  reorder?: number;
  perishable?: boolean;
  track: boolean;
  shelfDays: number;
};

/** Lays the manager's edits over an item and works status, days and the suggested order out again. */
export function applyEdit(s: StockItem, e: ItemEdit): StockItem {
  const del = DELIVERY[e.supplierId];
  const exp = e.track ? e.shelfDays : undefined;
  const status: Status = s.on <= 0 ? "out" : exp !== undefined && exp <= 0 ? "expired" : s.on < e.par * 0.5 ? "low" : s.on > e.par * 1.15 ? "over" : "ok";
  const unit = e.unit ?? s.unit;
  const step = unit === "pcs" ? 1 : 0.5;
  const short = s.daily > 0 && !!del && s.days < del.inDays;
  const need = Math.max(step, Math.ceil((e.par - s.on) / step) * step);
  return {
    ...s,
    name: e.name,
    unit,
    category: e.category || s.category,
    exp,
    loc: e.loc,
    supplierId: e.supplierId,
    supplier: supplierName(e.supplierId),
    cost: e.cost,
    par: e.par,
    value: s.on * e.cost,
    status,
    short,
    orderQty: status === "low" || status === "out" || status === "expired" ? need : 0,
  };
}

/** Category of each built-in ingredient. */
const BASE_CATEGORY: Record<string, string> = {
  chicken: "Meat & poultry", mutton: "Meat & poultry", beef: "Meat & poultry", fish: "Seafood",
  rice: "Grains, flour & pulses", flour: "Grains, flour & pulses", lentils: "Grains, flour & pulses", sugar: "Grains, flour & pulses",
  oil: "Spices & oils", ghee: "Spices & oils", spices: "Spices & oils",
  tea: "Beverages", cans: "Beverages", water: "Beverages",
  cheese: "Dairy & eggs", yoghurt: "Dairy & eggs", milk: "Dairy & eggs", cream: "Dairy & eggs",
  tomatoes: "Vegetables & herbs", onions: "Vegetables & herbs", "ginger-garlic": "Vegetables & herbs", chillies: "Vegetables & herbs", potatoes: "Vegetables & herbs", "lemon-mint": "Vegetables & herbs",
  buns: "Bakery", boxes: "Packaging",
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const STEP = (u: Unit, par: number) => (u === "pcs" ? 10 : u === "L" ? 1 : par >= 20 ? 5 : 0.5);

/** The stock list, scaled from Gulberg's figures to another branch (1 = Gulberg). */
/** `received` adds quantities (by ingredient id) already booked in on top of the base figures. */
export function buildStock(scale = 1, received: Record<string, number> = {}, added: NewStockItem[] = []): StockItem[] {
  const sc = (n: number, u: Unit) => (u === "pcs" ? Math.round(n * scale) : r1(n * scale));
  const base: StockItem[] = INGREDIENTS.map((ing, i) => {
    const base = RAW[ing.id];
    const r = { ...base, on: sc(base.on, ing.unit) + (received[ing.id] ?? 0), par: sc(base.par, ing.unit), daily: sc(base.daily, ing.unit) };
    const days = r.daily ? r.on / r.daily : 99;
    const status: Status = r.on <= 0 ? "out" : r.exp !== undefined && r.exp <= 0 ? "expired" : r.on < r.par * 0.5 ? "low" : r.on > r.par * 1.15 ? "over" : "ok";
    const del = DELIVERY[ing.supplier];
    const step = STEP(ing.unit, r.par);
    // top up to par
    const need = Math.max(step, Math.ceil((r.par - r.on) / step) * step);
    const short = days < del.inDays;
    return {
      id: ing.id,
      sku: skuOf(i + 1),
      category: BASE_CATEGORY[ing.id],
      name: ing.name,
      unit: ing.unit,
      cost: ing.cost,
      supplierId: ing.supplier,
      supplier: SUPPLIER_BY_ID.get(ing.supplier)!.name,
      ...r,
      days,
      status,
      short,
      orderQty: status === "over" || (status === "ok" && !(days < del.inDays + 1)) ? 0 : need,
      value: r.on * ing.cost,
      use7: Array.from({ length: 7 }, (_, d) => r1(r.daily * (0.8 + 0.35 * Math.abs(Math.sin(i * 1.7 + d * 1.3))) * (d === 4 || d === 5 ? 1.15 : 1))),
    };
  });
  return [...base, ...added.map((n, i) => fromNew(n, i, received[`new-${i}`] ?? 0))];
}

export const fmtQty = (n: number, u: string) => `${n % 1 ? n.toFixed(1) : n.toLocaleString("en-PK")} ${u}`;
export const daysLabel = (d: number) => (d <= 0 ? "Out now" : d < 1 ? `${Math.max(1, Math.round(d * 24))} hrs left` : d >= 30 ? "30+ days" : `${d.toFixed(1)} days`);

/** Actual use against what recipes say was used, and waste logged, this week (Gulberg, Rs). */
export const WEEK = { variance: -38_420, variancePct: -2.4, waste: 21_650, wastePct: 1.4 };

export const STATUS_TONE: Record<Status, { label: string; chip: string; dot: string; bar: string }> = {
  out: { label: "Out of stock", chip: "bg-[#fdeeec] text-[#b42318] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]", dot: "bg-[#d92d20]", bar: "#d4553f" },
  low: { label: "Low", chip: "bg-[#fdf3e1] text-[#a15c07] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]", dot: "bg-[#dc8a12]", bar: "#d9952b" },
  expired: { label: "Expired", chip: "bg-[#f7ecf1] text-[#8a3a5c] dark:bg-[#d946ef]/12 dark:text-[#f0abfc]", dot: "bg-[#a8456f]", bar: "#a8456f" },
  ok: { label: "Good", chip: "bg-[#ecf6ef] text-[#2f7a4b] dark:bg-[#22c55e]/12 dark:text-[#86efac]", dot: "bg-[#3f9a62]", bar: "#5a9f73" },
  over: { label: "Overstock", chip: "bg-[#eef2f8] text-[#3f5f8f] dark:bg-[#60a5fa]/12 dark:text-[#93c5fd]", dot: "bg-[#3f5f8f]", bar: "#6b84ab" },
};
