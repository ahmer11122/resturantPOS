/* Size templates for pricing a new dish, grouped by the kind of food. Each template lists its
   sizes from smallest to largest and a typical price ratio to the smallest one, so once the
   first price is in, the rest can be suggested (rounded to Rs 10) and then adjusted by hand. */

import type { BuiltInCategoryId } from "./menu-data";

export type FoodType = "desi" | "fastfood" | "bbq" | "rice" | "drinks" | "desserts";

export interface SizeTemplate {
  id: string;
  name: string;
  /** what it is usually used for */
  use: string;
  sizes: { label: string; ratio: number }[];
}

export const FOOD_TYPES: { id: FoodType; label: string; template: SizeTemplate[] }[] = [
  {
    id: "desi",
    label: "Desi",
    template: [
      { id: "half-full", name: "Half / Full", use: "Karahi, handi, qorma", sizes: [{ label: "Half", ratio: 1 }, { label: "Full", ratio: 1.85 }] },
      { id: "qtr-half-full", name: "Quarter / Half / Full", use: "Karahi by the kilo", sizes: [{ label: "Quarter", ratio: 1 }, { label: "Half", ratio: 1.8 }, { label: "Full", ratio: 3.4 }] },
      { id: "single-double", name: "Single / Double", use: "Nihari, haleem, daal", sizes: [{ label: "Single", ratio: 1 }, { label: "Double", ratio: 1.9 }] },
      { id: "half-kg", name: "½ kg / 1 kg", use: "Mutton & chicken by weight", sizes: [{ label: "½ kg", ratio: 1 }, { label: "1 kg", ratio: 1.95 }] },
    ],
  },
  {
    id: "fastfood",
    label: "Fast food",
    template: [
      { id: "s-m-l", name: "Small / Medium / Large", use: "Pizza, fries, wings", sizes: [{ label: "Small", ratio: 1 }, { label: "Medium", ratio: 1.35 }, { label: "Large", ratio: 1.7 }] },
      { id: "reg-large", name: "Regular / Large", use: "Burgers, wraps, shawarma", sizes: [{ label: "Regular", ratio: 1 }, { label: "Large", ratio: 1.4 }] },
      { id: "single-double-patty", name: "Single / Double patty", use: "Beef & chicken burgers", sizes: [{ label: "Single", ratio: 1 }, { label: "Double", ratio: 1.5 }] },
      { id: "pizza-inch", name: '7" / 10" / 13"', use: "Pizza by size", sizes: [{ label: '7"', ratio: 1 }, { label: '10"', ratio: 1.6 }, { label: '13"', ratio: 2.3 }] },
      { id: "meal", name: "Item / Meal", use: "Burger with fries and drink", sizes: [{ label: "Item only", ratio: 1 }, { label: "Meal", ratio: 1.45 }] },
    ],
  },
  {
    id: "bbq",
    label: "BBQ & grill",
    template: [
      { id: "pcs", name: "4 pcs / 8 pcs", use: "Seekh kebab, boti", sizes: [{ label: "4 pcs", ratio: 1 }, { label: "8 pcs", ratio: 1.9 }] },
      { id: "leg-breast", name: "Leg / Breast", use: "Chicken tikka", sizes: [{ label: "Leg", ratio: 1 }, { label: "Breast", ratio: 1.08 }] },
      { id: "bbq-half-full", name: "Half / Full", use: "Tandoori & sajji", sizes: [{ label: "Half", ratio: 1 }, { label: "Full", ratio: 1.85 }] },
      { id: "single-platter", name: "Single / Platter", use: "Mixed grill", sizes: [{ label: "Single", ratio: 1 }, { label: "Platter", ratio: 3.5 }] },
    ],
  },
  {
    id: "rice",
    label: "Rice",
    template: [
      { id: "single-full", name: "Single / Full", use: "Biryani, pulao", sizes: [{ label: "Single", ratio: 1 }, { label: "Full", ratio: 1.9 }] },
      { id: "half-full-family", name: "Half / Full / Family", use: "Biryani for sharing", sizes: [{ label: "Half", ratio: 1 }, { label: "Full", ratio: 1.8 }, { label: "Family", ratio: 3.2 }] },
    ],
  },
  {
    id: "drinks",
    label: "Drinks",
    template: [
      { id: "bottles", name: "300 ml / 1 L / 1.5 L / 2.25 L", use: "Pepsi, Coke, Sprite", sizes: [{ label: "300 ml", ratio: 1 }, { label: "1 L", ratio: 1.85 }, { label: "1.5 L", ratio: 2.35 }, { label: "2.25 L", ratio: 3.15 }] },
      { id: "small-large", name: "Small / Large", use: "Shakes, lassi, juice", sizes: [{ label: "Small", ratio: 1 }, { label: "Large", ratio: 1.6 }] },
      { id: "glass-jug", name: "Glass / Jug", use: "Mint margarita, lemonade", sizes: [{ label: "Glass", ratio: 1 }, { label: "Jug", ratio: 3.2 }] },
      { id: "cup-pot", name: "Cup / Pot", use: "Chai, green tea", sizes: [{ label: "Cup", ratio: 1 }, { label: "Pot", ratio: 2.8 }] },
    ],
  },
  {
    id: "desserts",
    label: "Desserts",
    template: [
      { id: "single-family", name: "Single / Family", use: "Kheer, halwa, custard", sizes: [{ label: "Single", ratio: 1 }, { label: "Family", ratio: 3 }] },
      { id: "scoops", name: "1 / 2 / 3 scoops", use: "Ice cream, kulfi", sizes: [{ label: "1 scoop", ratio: 1 }, { label: "2 scoops", ratio: 1.8 }, { label: "3 scoops", ratio: 2.5 }] },
      { id: "pcs-dessert", name: "2 pcs / 6 pcs", use: "Gulab jamun, ras malai", sizes: [{ label: "2 pcs", ratio: 1 }, { label: "6 pcs", ratio: 2.8 }] },
    ],
  },
];

/** The food type a menu section usually prices like. */
export const FOOD_TYPE_FOR: Record<BuiltInCategoryId, FoodType> = {
  curries: "desi",
  bbq: "bbq",
  rice: "rice",
  breads: "desi",
  fastfood: "fastfood",
  starters: "fastfood",
  drinks: "drinks",
  desserts: "desserts",
};

/** The pricing a built-in section usually starts with: a size template id, or null for one price
    (naan and starters sell at a single price). */
export const PRICING_FOR: Record<BuiltInCategoryId, string | null> = {
  curries: "half-full",
  bbq: "pcs",
  rice: "single-full",
  breads: null,
  fastfood: "s-m-l",
  starters: null,
  drinks: "small-large",
  desserts: "single-family",
};

export const templateById = (id: string) => FOOD_TYPES.flatMap((f) => f.template).find((t) => t.id === id);

export const suggestPrice = (base: number, ratio: number) => Math.max(10, Math.round((base * ratio) / 10) * 10);
