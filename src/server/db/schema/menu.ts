import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const foodTypes = sqliteTable("food_types", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  photoUrl: text("photo_url").notNull().default(""),
  sizesJson: text("sizes_json").notNull().default("[]"),
  createdAt: integer("created_at").notNull(),
});

export const menuSections = sqliteTable("menu_sections", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  emoji: text("emoji").notNull().default("🍽️"),
  photoUrl: text("photo_url").notNull().default(""),
  tint: text("tint").notNull().default(""),
  foodType: text("food_type").notNull().default("desi"),
  defaultStation: text("default_station", {
    enum: ["Kitchen", "BBQ", "Tandoor", "Bar"],
  })
    .notNull()
    .default("Kitchen"),
  addOnsJson: text("add_ons_json").notNull().default("[]"),
  costRatio: real("cost_ratio").notNull().default(0.35),
  note: text("note").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  isCustom: integer("is_custom").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
  deletedAt: integer("deleted_at"),
});

export const menuItems = sqliteTable(
  "menu_items",
  {
    id: text("id").primaryKey(),
    sectionId: text("section_id")
      .notNull()
      .references(() => menuSections.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🍛"),
    description: text("description").notNull().default(""),
    imageUrl: text("image_url").notNull().default(""),
    basePrice: integer("base_price").notNull(),
    costPrice: integer("cost_price").notNull().default(0),
    station: text("station", {
      enum: ["Kitchen", "BBQ", "Tandoor", "Bar"],
    })
      .notNull()
      .default("Kitchen"),
    popular: integer("popular").notNull().default(0),
    soldOut: integer("sold_out").notNull().default(0),
    isDeal: integer("is_deal").notNull().default(0),
    aliases: text("aliases").notNull().default(""),
    variantsJson: text("variants_json").notNull().default("[]"),
    modifiersJson: text("modifiers_json").notNull().default("[]"),
    dealPartsJson: text("deal_parts_json").notNull().default("[]"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [index("idx_menu_items_section_sold").on(t.sectionId, t.soldOut)],
);

export const dishRecipes = sqliteTable(
  "dish_recipes",
  {
    id: text("id").primaryKey(),
    menuItemId: text("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "cascade" }),
    variantId: text("variant_id"),
    stockSku: text("stock_sku").notNull(),
    qtyBasePerUnit: integer("qty_base_per_unit").notNull(),
  },
  (t) => [
    index("idx_dish_recipes_item").on(t.menuItemId),
    index("idx_dish_recipes_stock_sku").on(t.stockSku),
  ],
);

export type FoodTypeRow = typeof foodTypes.$inferSelect;
export type MenuSectionRow = typeof menuSections.$inferSelect;
export type MenuItemRow = typeof menuItems.$inferSelect;
export type DishRecipeRow = typeof dishRecipes.$inferSelect;
