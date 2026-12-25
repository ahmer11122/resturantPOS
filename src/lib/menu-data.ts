/* Demo menu. Prices in PKR. Replace with the menu API later. */

export interface Variant {
  id: string;
  label: string;
  price: number;
}

export interface ModifierOption {
  id: string;
  label: string;
  price: number;
}

export interface ModifierGroup {
  id: string;
  label: string;
  type: "single" | "multi";
  required?: boolean;
  options: ModifierOption[];
}

/** One dish inside a deal: which item, which size (if it has sizes) and how many. */
export interface DealPart {
  itemId: string;
  variantId?: string;
  qty: number;
}

export interface MenuItem {
  id: string;
  name: string;
  category: CategoryId;
  emoji: string;
  description?: string;
  price: number; // base price when there are no variants
  variants?: Variant[];
  modifiers?: ModifierGroup[];
  popular?: boolean;
  soldOut?: boolean;
  station: "Kitchen" | "BBQ" | "Tandoor" | "Bar";
  /** optional custom search aliases / Roman-Urdu shorthand, comma-separated */
  aliases?: string;
  /** ingredient cost of one base portion, for margin; estimated per category when not set */
  cost?: number;
  /** set on a deal: the dishes it is made of, sold together at `price` */
  deal?: DealPart[];
}

/** Typical food-cost share per category, used to estimate cost for the demo menu. */
export const COST_RATIO: Record<BuiltInCategoryId, number> = {
  curries: 0.38,
  bbq: 0.4,
  rice: 0.33,
  breads: 0.2,
  fastfood: 0.36,
  starters: 0.3,
  drinks: 0.22,
  desserts: 0.28,
};

export const STATIONS: MenuItem["station"][] = ["Kitchen", "BBQ", "Tandoor", "Bar"];

/** Emojis that render on Windows 10 too (newer ones like 🫓 show as empty boxes there). */
export const DISH_EMOJIS = ["🍛", "🥘", "🍲", "🍚", "🍗", "🍖", "🍢", "🍡", "🥙", "🌯", "🍔", "🥪", "🍟", "🍕", "🥗", "🥣", "🐟", "🍤", "🥚", "🍮", "🍦", "🍰", "🍹", "🥤", "🥛", "☕", "🍵", "💧"];

export type BuiltInCategoryId = "curries" | "bbq" | "rice" | "breads" | "fastfood" | "starters" | "drinks" | "desserts";
/** A built-in section or one staff added (see lib/menu-sections). */
export type CategoryId = BuiltInCategoryId | (string & {});

export const categories: { id: BuiltInCategoryId | "popular" | "all"; label: string; emoji: string }[] = [
  { id: "popular", label: "Popular", emoji: "⭐" },
  { id: "all", label: "All items", emoji: "🍽️" },
  { id: "curries", label: "Karahi & Curries", emoji: "🍛" },
  { id: "bbq", label: "BBQ", emoji: "🍢" },
  { id: "rice", label: "Rice", emoji: "🍚" },
  { id: "breads", label: "Breads", emoji: "🥙" },
  { id: "fastfood", label: "Fast food", emoji: "🍔" },
  { id: "starters", label: "Starters", emoji: "🥣" },
  { id: "drinks", label: "Drinks", emoji: "🥤" },
  { id: "desserts", label: "Desserts", emoji: "🍮" },
];

const SPICE: ModifierGroup = {
  id: "spice",
  label: "Spice level",
  type: "single",
  required: true,
  options: [
    { id: "mild", label: "Mild", price: 0 },
    { id: "medium", label: "Medium", price: 0 },
    { id: "hot", label: "Hot", price: 0 },
  ],
};

const KARAHI_EXTRAS: ModifierGroup = {
  id: "extras",
  label: "Extras",
  type: "multi",
  options: [
    { id: "butter", label: "Extra butter", price: 150 },
    { id: "chilli", label: "Green chillies", price: 0 },
    { id: "ginger", label: "Extra ginger", price: 0 },
  ],
};

const HALF_FULL = (half: number, full: number): Variant[] => [
  { id: "half", label: "Half", price: half },
  { id: "full", label: "Full", price: full },
];

/** Bottle sizes for soft drinks (Pakistan restaurant pricing). */
const SOFT_SIZES: Variant[] = [
  { id: "300ml", label: "300 ml", price: 120 },
  { id: "1l", label: "1 L", price: 220 },
  { id: "1.5l", label: "1.5 L", price: 280 },
  { id: "2.25l", label: "2.25 L", price: 380 },
];

export const menu: MenuItem[] = [
  // Karahi & curries
  { id: "chk-karahi", name: "Chicken Karahi", category: "curries", emoji: "🍛", description: "Tomato, ginger and green chilli, cooked in a wok", price: 1050, variants: HALF_FULL(1050, 1950), modifiers: [SPICE, KARAHI_EXTRAS], popular: true, station: "Kitchen" },
  { id: "mtn-karahi", name: "Mutton Karahi", category: "curries", emoji: "🥘", description: "Bone-in mutton, slow cooked", price: 1750, variants: HALF_FULL(1750, 3300), modifiers: [SPICE, KARAHI_EXTRAS], station: "Kitchen" },
  { id: "white-handi", name: "Chicken White Handi", category: "curries", emoji: "🍲", description: "Cream, yoghurt and black pepper", price: 1150, variants: HALF_FULL(1150, 2100), modifiers: [SPICE], station: "Kitchen" },
  {
    id: "nihari", name: "Beef Nihari", category: "curries", emoji: "🍲", description: "Overnight-cooked beef shank", price: 950, popular: true, station: "Kitchen",
    modifiers: [{ id: "nihari-extra", label: "Add-ons", type: "multi", options: [{ id: "nalli", label: "Nalli", price: 350 }, { id: "maghaz", label: "Maghaz", price: 400 }, { id: "tarka", label: "Extra tarka", price: 100 }] }],
  },
  { id: "daal", name: "Daal Makhni", category: "curries", emoji: "🥣", price: 650, station: "Kitchen" },

  // BBQ
  { id: "tikka", name: "Chicken Tikka", category: "bbq", emoji: "🍗", price: 650, variants: [{ id: "leg", label: "Leg", price: 650 }, { id: "breast", label: "Breast", price: 700 }], modifiers: [SPICE], popular: true, station: "BBQ" },
  { id: "seekh", name: "Seekh Kebab (4 pcs)", category: "bbq", emoji: "🍢", price: 900, variants: [{ id: "beef", label: "Beef", price: 900 }, { id: "chicken", label: "Chicken", price: 850 }], popular: true, station: "BBQ" },
  { id: "malai", name: "Malai Boti", category: "bbq", emoji: "🍢", price: 950, station: "BBQ" },
  { id: "reshmi", name: "Reshmi Kebab", category: "bbq", emoji: "🍡", price: 850, station: "BBQ" },
  { id: "chops", name: "Mutton Chops", category: "bbq", emoji: "🍖", price: 1800, soldOut: true, station: "BBQ" },

  // Rice
  { id: "chk-biryani", name: "Chicken Biryani", category: "rice", emoji: "🍚", price: 450, variants: [{ id: "single", label: "Single", price: 450 }, { id: "full", label: "Full", price: 850 }], modifiers: [{ id: "raita", label: "Sides", type: "multi", options: [{ id: "raita", label: "Raita", price: 80 }, { id: "salad", label: "Salad", price: 100 }] }], popular: true, station: "Kitchen" },
  { id: "mtn-biryani", name: "Mutton Biryani", category: "rice", emoji: "🍛", price: 650, variants: [{ id: "single", label: "Single", price: 650 }, { id: "full", label: "Full", price: 1250 }], station: "Kitchen" },
  { id: "pulao", name: "Mutton Pulao", category: "rice", emoji: "🍚", price: 1100, station: "Kitchen" },

  // Breads
  { id: "naan", name: "Plain Naan", category: "breads", emoji: "🥙", price: 60, popular: true, station: "Tandoor" },
  { id: "garlic-naan", name: "Garlic Naan", category: "breads", emoji: "🥙", price: 150, popular: true, station: "Tandoor" },
  { id: "roghni", name: "Roghni Naan", category: "breads", emoji: "🥙", price: 120, station: "Tandoor" },
  { id: "roti", name: "Tandoori Roti", category: "breads", emoji: "🥙", price: 40, station: "Tandoor" },
  { id: "khameeri", name: "Khameeri Roti", category: "breads", emoji: "🥙", price: 70, station: "Tandoor" },

  // Fast food
  {
    id: "zinger", name: "Zinger Burger", category: "fastfood", emoji: "🍔", price: 700, popular: true, station: "Kitchen",
    modifiers: [
      { id: "meal", label: "Make it a meal", type: "single", options: [{ id: "no", label: "Burger only", price: 0 }, { id: "meal", label: "Fries + drink", price: 350 }] },
      { id: "burger-extra", label: "Extras", type: "multi", options: [{ id: "cheese", label: "Cheese slice", price: 80 }, { id: "jalapeno", label: "Jalapeños", price: 60 }] },
    ],
  },
  { id: "club", name: "Club Sandwich", category: "fastfood", emoji: "🥪", price: 750, station: "Kitchen" },
  { id: "fries", name: "Loaded Fries", category: "fastfood", emoji: "🍟", price: 650, station: "Kitchen" },
  { id: "shawarma", name: "Chicken Shawarma", category: "fastfood", emoji: "🌯", price: 450, station: "Kitchen" },

  // Starters
  { id: "soup", name: "Chicken Corn Soup", category: "starters", emoji: "🥣", price: 350, variants: [{ id: "single", label: "Single", price: 350 }, { id: "family", label: "Family", price: 950 }], station: "Kitchen" },
  { id: "fish", name: "Finger Fish", category: "starters", emoji: "🐟", price: 1200, station: "Kitchen" },
  { id: "raita", name: "Raita", category: "starters", emoji: "🥛", price: 120, station: "Kitchen" },
  { id: "salad", name: "Fresh Salad", category: "starters", emoji: "🥗", price: 200, station: "Kitchen" },

  // Drinks
  { id: "mint-marg", name: "Mint Margarita", category: "drinks", emoji: "🍹", price: 380, popular: true, station: "Bar" },
  { id: "lassi", name: "Lassi", category: "drinks", emoji: "🥛", price: 300, variants: [{ id: "sweet", label: "Sweet", price: 300 }, { id: "salted", label: "Salted", price: 280 }], station: "Bar" },
  // soft drinks by the bottle: small 300 ml up to the 2.25 L family bottle
  { id: "pepsi", name: "Pepsi", category: "drinks", emoji: "🥤", description: "Ice-cold Pepsi, served by the bottle.", price: 120, variants: SOFT_SIZES, station: "Bar" },
  { id: "coke", name: "Coca-Cola", category: "drinks", emoji: "🥤", description: "Classic Coca-Cola, served chilled.", price: 120, variants: SOFT_SIZES, station: "Bar" },
  { id: "sprite", name: "Sprite", category: "drinks", emoji: "🥤", description: "Lemon-lime Sprite, served chilled.", price: 120, variants: SOFT_SIZES, station: "Bar" },
  { id: "fanta", name: "Fanta Orange", category: "drinks", emoji: "🥤", description: "Orange Fanta, served chilled.", price: 120, variants: SOFT_SIZES, station: "Bar" },
  { id: "7up", name: "7UP", category: "drinks", emoji: "🥤", description: "Lemon-lime 7UP, served chilled.", price: 120, variants: SOFT_SIZES, station: "Bar" },
  { id: "water", name: "Mineral Water", category: "drinks", emoji: "💧", price: 80, variants: [{ id: "small", label: "Small", price: 80 }, { id: "large", label: "Large", price: 150 }], station: "Bar" },
  { id: "chai", name: "Doodh Patti Chai", category: "drinks", emoji: "☕", price: 180, station: "Bar" },

  // Desserts
  { id: "gulab", name: "Gulab Jamun (2 pcs)", category: "desserts", emoji: "🍮", price: 250, station: "Kitchen" },
  { id: "kheer", name: "Kheer", category: "desserts", emoji: "🍚", price: 300, station: "Kitchen" },
  { id: "kulfi", name: "Kulfi", category: "desserts", emoji: "🍦", price: 280, station: "Kitchen" },
];

/** Price shown on the menu card: lowest variant, or the base price. */
export const fromPrice = (item: MenuItem) => (item.variants ? Math.min(...item.variants.map((v) => v.price)) : item.price);

export const needsOptions = (item: MenuItem) => Boolean(item.variants?.length || item.modifiers?.length);

/* Charges — keep in one place so they are easy to change per branch/province.
   Settings → Taxes & charges overwrites the first three (lib/settings.ts applyCharges). */
export const CHARGES: { serviceRate: number; taxRate: number; deliveryFee: number; discountPresets: readonly number[] } = {
  serviceRate: 0.05, // dine-in only
  taxRate: 0.16, // sales tax on services
  deliveryFee: 150,
  discountPresets: [0, 5, 10, 15, 20],
};
