/* Extras offered in the terminal's add-to-cart form. Category add-ons are priced options on the
   dish itself (they ride on the same cart line); drinks and sides are menu items added as their
   own lines. Replace with the menu API's add-on groups later. */

import type { CategoryId } from "./menu-data";

export interface AddOn {
  id: string;
  label: string;
  price: number;
}

export const CATEGORY_ADD_ONS: Partial<Record<CategoryId, AddOn[]>> = {
  curries: [
    { id: "extra-gravy", label: "Extra gravy", price: 150 },
    { id: "butter-tarka", label: "Butter tarka", price: 120 },
    { id: "extra-cheese", label: "Cheese topping", price: 180 },
    { id: "fresh-cream", label: "Fresh cream", price: 100 },
  ],
  bbq: [
    { id: "mint-chutney", label: "Mint chutney", price: 40 },
    { id: "garlic-mayo", label: "Garlic mayo", price: 60 },
    { id: "cheese-dip", label: "Cheese dip", price: 120 },
    { id: "lemon-onion", label: "Lemon & onion", price: 0 },
  ],
  rice: [
    { id: "boiled-egg", label: "Boiled egg", price: 60 },
    { id: "extra-masala", label: "Extra masala", price: 80 },
    { id: "fried-onion", label: "Fried onion", price: 40 },
    { id: "extra-chicken", label: "Extra chicken", price: 220 },
  ],
  breads: [
    { id: "butter", label: "Butter on top", price: 40 },
    { id: "cheese", label: "Cheese filling", price: 150 },
    { id: "garlic", label: "Garlic & herbs", price: 60 },
  ],
  fastfood: [
    { id: "extra-cheese", label: "Extra cheese", price: 120 },
    { id: "jalapenos", label: "Jalapeños", price: 60 },
    { id: "extra-patty", label: "Extra patty", price: 250 },
    { id: "extra-sauce", label: "Extra sauce", price: 40 },
  ],
  starters: [
    { id: "extra-cheese", label: "Extra cheese", price: 100 },
    { id: "chilli-sauce", label: "Chilli sauce", price: 30 },
    { id: "extra-portion", label: "Extra portion", price: 180 },
  ],
  drinks: [
    { id: "extra-ice", label: "Extra ice", price: 0 },
    { id: "less-sugar", label: "Less sugar", price: 0 },
    { id: "upsize", label: "Upsize", price: 80 },
  ],
  desserts: [
    { id: "extra-scoop", label: "Extra scoop", price: 150 },
    { id: "nuts", label: "Crushed nuts", price: 60 },
    { id: "chocolate", label: "Chocolate sauce", price: 80 },
  ],
};

/** Drinks offered with a dish, in this order (shown when they exist and are in stock). */
export const DRINK_IDS = ["pepsi", "coke", "sprite", "fanta", "7up", "mint-marg", "lassi", "water"];

/** Menu items suggested as sides next to a dish (shown when they exist and are in stock). */
export const SIDE_IDS = ["raita", "salad", "fries", "garlic-naan", "naan", "soup"];
