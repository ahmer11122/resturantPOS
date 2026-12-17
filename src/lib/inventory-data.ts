/*
 * Raw materials, suppliers and recipes for the inventory reports. Recipes are per plate (an average of
 * the sizes sold), so dishes sold × recipe = what the kitchen should have used. Replace with the Stock
 * module's own tables when it exists.
 */

export type Unit = "kg" | "L" | "pcs";

export interface Supplier {
  id: string;
  name: string;
  /** days between deliveries */
  every: number;
  /** days of credit; 0 = paid in cash on delivery */
  terms: number;
}

export const SUPPLIERS: Supplier[] = [
  { id: "poultry", name: "Al-Madina Poultry", every: 1, terms: 7 },
  { id: "meat", name: "Lahore Meat Co.", every: 2, terms: 15 },
  { id: "sabzi", name: "Badami Bagh Sabzi Mandi", every: 1, terms: 0 },
  { id: "dairy", name: "Dairy Fresh Lahore", every: 1, terms: 7 },
  { id: "metro", name: "Metro Cash & Carry", every: 7, terms: 0 },
  { id: "drinks", name: "Pepsi & Coke Distributor", every: 7, terms: 15 },
  { id: "pack", name: "Packaging House", every: 14, terms: 30 },
];

export interface Ingredient {
  id: string;
  name: string;
  unit: Unit;
  /** Rs per unit */
  cost: number;
  supplier: string;
  /** spoils fast: more of it is wasted */
  perishable?: boolean;
}

export const INGREDIENTS: Ingredient[] = [
  { id: "chicken", name: "Chicken (boneless & curry cut)", unit: "kg", cost: 690, supplier: "poultry", perishable: true },
  { id: "mutton", name: "Mutton", unit: "kg", cost: 2450, supplier: "meat", perishable: true },
  { id: "beef", name: "Beef", unit: "kg", cost: 1380, supplier: "meat", perishable: true },
  { id: "fish", name: "Fish (sole fillet)", unit: "kg", cost: 1650, supplier: "meat", perishable: true },
  { id: "rice", name: "Basmati rice", unit: "kg", cost: 430, supplier: "metro" },
  { id: "flour", name: "Flour (atta & maida)", unit: "kg", cost: 145, supplier: "metro" },
  { id: "oil", name: "Cooking oil", unit: "L", cost: 545, supplier: "metro" },
  { id: "ghee", name: "Desi ghee", unit: "kg", cost: 1950, supplier: "metro" },
  { id: "spices", name: "Spice mixes", unit: "kg", cost: 1850, supplier: "metro" },
  { id: "lentils", name: "Lentils (daal)", unit: "kg", cost: 390, supplier: "metro" },
  { id: "sugar", name: "Sugar", unit: "kg", cost: 165, supplier: "metro" },
  { id: "tea", name: "Tea leaves", unit: "kg", cost: 1650, supplier: "metro" },
  { id: "cheese", name: "Cheese", unit: "kg", cost: 1900, supplier: "metro" },
  { id: "yoghurt", name: "Yoghurt", unit: "kg", cost: 270, supplier: "dairy", perishable: true },
  { id: "milk", name: "Milk", unit: "L", cost: 220, supplier: "dairy", perishable: true },
  { id: "cream", name: "Fresh cream", unit: "L", cost: 920, supplier: "dairy", perishable: true },
  { id: "tomatoes", name: "Tomatoes", unit: "kg", cost: 170, supplier: "sabzi", perishable: true },
  { id: "onions", name: "Onions", unit: "kg", cost: 125, supplier: "sabzi", perishable: true },
  { id: "ginger-garlic", name: "Ginger & garlic", unit: "kg", cost: 540, supplier: "sabzi", perishable: true },
  { id: "chillies", name: "Green chillies & coriander", unit: "kg", cost: 260, supplier: "sabzi", perishable: true },
  { id: "potatoes", name: "Potatoes", unit: "kg", cost: 115, supplier: "sabzi" },
  { id: "lemon-mint", name: "Lemon & mint", unit: "kg", cost: 420, supplier: "sabzi", perishable: true },
  { id: "buns", name: "Burger buns & bread", unit: "pcs", cost: 38, supplier: "metro", perishable: true },
  { id: "cans", name: "Soft drink cans", unit: "pcs", cost: 98, supplier: "drinks" },
  { id: "water", name: "Water bottles", unit: "pcs", cost: 48, supplier: "drinks" },
  { id: "boxes", name: "Takeaway boxes & bags", unit: "pcs", cost: 29, supplier: "pack" },
];

export const ING_BY_ID = new Map(INGREDIENTS.map((i) => [i.id, i]));
export const SUPPLIER_BY_ID = new Map(SUPPLIERS.map((s) => [s.id, s]));

/** What one plate of each dish uses. */
export const RECIPES: Record<string, Record<string, number>> = {
  "chk-karahi": { chicken: 0.5, tomatoes: 0.25, oil: 0.08, "ginger-garlic": 0.03, chillies: 0.02, spices: 0.015 },
  "mtn-karahi": { mutton: 0.5, tomatoes: 0.25, ghee: 0.08, "ginger-garlic": 0.03, chillies: 0.02, spices: 0.015 },
  "white-handi": { chicken: 0.45, yoghurt: 0.15, cream: 0.08, oil: 0.06, spices: 0.01 },
  nihari: { beef: 0.35, flour: 0.03, ghee: 0.06, spices: 0.02, "ginger-garlic": 0.02 },
  daal: { lentils: 0.18, cream: 0.04, ghee: 0.04, onions: 0.05, spices: 0.008 },
  tikka: { chicken: 0.35, yoghurt: 0.05, spices: 0.01, oil: 0.02 },
  seekh: { beef: 0.28, onions: 0.04, spices: 0.01 },
  malai: { chicken: 0.3, cream: 0.06, cheese: 0.02, spices: 0.005 },
  reshmi: { chicken: 0.3, cream: 0.04, yoghurt: 0.04 },
  chops: { mutton: 0.4, yoghurt: 0.05, spices: 0.01 },
  "chk-biryani": { rice: 0.2, chicken: 0.2, oil: 0.04, yoghurt: 0.04, onions: 0.06, spices: 0.012 },
  "mtn-biryani": { rice: 0.2, mutton: 0.2, ghee: 0.04, yoghurt: 0.04, onions: 0.06, spices: 0.012 },
  pulao: { rice: 0.22, mutton: 0.2, ghee: 0.04, onions: 0.05 },
  naan: { flour: 0.14 },
  "garlic-naan": { flour: 0.14, "ginger-garlic": 0.01, ghee: 0.01 },
  roghni: { flour: 0.15, ghee: 0.02, milk: 0.03 },
  roti: { flour: 0.1 },
  khameeri: { flour: 0.14, milk: 0.02, sugar: 0.01 },
  zinger: { chicken: 0.18, flour: 0.04, buns: 1, oil: 0.06, cheese: 0.02 },
  club: { buns: 1, chicken: 0.12, cheese: 0.03 },
  fries: { potatoes: 0.3, oil: 0.08, cheese: 0.05 },
  shawarma: { chicken: 0.14, flour: 0.08, yoghurt: 0.03 },
  soup: { chicken: 0.06, flour: 0.02 },
  fish: { fish: 0.25, flour: 0.04, oil: 0.1 },
  raita: { yoghurt: 0.15 },
  salad: { tomatoes: 0.12, onions: 0.08 },
  "mint-marg": { "lemon-mint": 0.05, sugar: 0.03 },
  lassi: { yoghurt: 0.25, sugar: 0.03, milk: 0.1 },
  pepsi: { cans: 1 },
  coke: { cans: 1 },
  sprite: { cans: 1 },
  fanta: { cans: 1 },
  "7up": { cans: 1 },
  water: { water: 1 },
  chai: { milk: 0.15, tea: 0.008, sugar: 0.015 },
  gulab: { flour: 0.03, milk: 0.05, sugar: 0.04, ghee: 0.02 },
  kheer: { milk: 0.25, rice: 0.03, sugar: 0.04 },
  kulfi: { milk: 0.2, sugar: 0.03, cream: 0.02 },
};

/** Boxes and bags per takeaway or delivery order. */
export const BOXES_PER_ORDER = 2.2;

/** What a list of dishes sold should have used, by ingredient. */
export function usageOf(items: Iterable<{ id: string; qty: number }>, packedOrders = 0): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) {
    const rec = RECIPES[it.id];
    if (!rec) continue;
    for (const [ing, q] of Object.entries(rec)) out[ing] = (out[ing] ?? 0) + q * it.qty;
  }
  if (packedOrders) out.boxes = (out.boxes ?? 0) + packedOrders * BOXES_PER_ORDER;
  return out;
}

export const qtyText = (q: number, unit: Unit) => (unit === "pcs" ? `${Math.round(q).toLocaleString("en-PK")} pcs` : `${q >= 100 ? Math.round(q).toLocaleString("en-PK") : q.toFixed(1)} ${unit}`);
