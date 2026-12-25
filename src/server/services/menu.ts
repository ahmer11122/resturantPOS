import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { AddOn } from "@/lib/add-ons";
import { newId } from "@/lib/id";
import type { DealPart, ModifierGroup, Variant } from "@/lib/menu-data";
import type { KdsStation } from "@/lib/permissions";
import type {
  CreateFoodTypeInput,
  CreateMenuItemInput,
  CreateSectionInput,
  UpdateMenuItemInput,
  UpdateSectionInput,
} from "@/lib/validators/menu";
import type { PosDb } from "@/server/db";
import {
  dishRecipes,
  foodTypes,
  menuItems,
  menuSections,
  type DishRecipeRow,
  type FoodTypeRow,
  type MenuItemRow,
  type MenuSectionRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";

/**
 * Exact bulk percentage adjustment rounding used by both the UI preview and server bulk-price:
 * nearest Rs 5 under Rs 100, nearest Rs 10 at/above Rs 100, moving by at least one step.
 */
export function adjustedPrice(price: number, pct: number): number {
  const step = price < 100 ? 5 : 10;
  let next = Math.round((price * (1 + pct / 100)) / step) * step;
  if (pct > 0 && next <= price) next = price + step;
  if (pct < 0 && next >= price) next = price - step;
  return Math.max(step, next);
}

export interface MenuSectionDto {
  id: string;
  label: string;
  emoji: string;
  photoUrl: string;
  tint: string;
  foodType: string;
  defaultStation: KdsStation;
  addOns: AddOn[];
  costRatio: number;
  note: string;
  sortOrder: number;
  isCustom: boolean;
  updatedAt: number;
}

export interface DishRecipeDto {
  id: string;
  menuItemId: string;
  variantId: string | null;
  stockSku: string;
  qtyBasePerUnit: number;
}

export interface MenuItemDto {
  id: string;
  sectionId: string;
  name: string;
  emoji: string;
  description: string;
  imageUrl: string;
  basePrice: number;
  costPrice: number;
  station: KdsStation;
  popular: boolean;
  soldOut: boolean;
  isDeal: boolean;
  aliases: string;
  variants: Variant[];
  modifiers: ModifierGroup[];
  dealParts: DealPart[];
  recipes: DishRecipeDto[];
  sortOrder: number;
  updatedAt: number;
}

export interface FoodTypeDto {
  id: string;
  name: string;
  photoUrl: string;
  sizes: string[];
  createdAt: number;
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function toSectionDto(row: MenuSectionRow): MenuSectionDto {
  return {
    id: row.id,
    label: row.label,
    emoji: row.emoji,
    photoUrl: row.photoUrl,
    tint: row.tint,
    foodType: row.foodType,
    defaultStation: row.defaultStation,
    addOns: parseJsonArray<AddOn>(row.addOnsJson),
    costRatio: row.costRatio,
    note: row.note,
    sortOrder: row.sortOrder,
    isCustom: row.isCustom === 1,
    updatedAt: row.updatedAt,
  };
}

function toItemDto(row: MenuItemRow, recipes: DishRecipeRow[] = []): MenuItemDto {
  return {
    id: row.id,
    sectionId: row.sectionId,
    name: row.name,
    emoji: row.emoji,
    description: row.description,
    imageUrl: row.imageUrl,
    basePrice: row.basePrice,
    costPrice: row.costPrice,
    station: row.station,
    popular: row.popular === 1,
    soldOut: row.soldOut === 1,
    isDeal: row.isDeal === 1,
    aliases: row.aliases,
    variants: parseJsonArray<Variant>(row.variantsJson),
    modifiers: parseJsonArray<ModifierGroup>(row.modifiersJson),
    dealParts: parseJsonArray<DealPart>(row.dealPartsJson),
    recipes: recipes.map((r) => ({
      id: r.id,
      menuItemId: r.menuItemId,
      variantId: r.variantId,
      stockSku: r.stockSku,
      qtyBasePerUnit: r.qtyBasePerUnit,
    })),
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  };
}

function toFoodTypeDto(row: FoodTypeRow): FoodTypeDto {
  return {
    id: row.id,
    name: row.name,
    photoUrl: row.photoUrl,
    sizes: parseJsonArray<string>(row.sizesJson),
    createdAt: row.createdAt,
  };
}

function slugify(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

export function getFullMenu(db: PosDb): {
  sections: MenuSectionDto[];
  items: MenuItemDto[];
  foodTypes: FoodTypeDto[];
} {
  const sectionRows = db
    .select()
    .from(menuSections)
    .where(isNull(menuSections.deletedAt))
    .orderBy(asc(menuSections.sortOrder), asc(menuSections.label))
    .all();

  const itemRows = db
    .select()
    .from(menuItems)
    .where(isNull(menuItems.deletedAt))
    .orderBy(asc(menuItems.sortOrder), asc(menuItems.name))
    .all();

  const recipeRows = db.select().from(dishRecipes).all();
  const recipesByItem = new Map<string, DishRecipeRow[]>();
  for (const r of recipeRows) {
    const list = recipesByItem.get(r.menuItemId);
    if (list) list.push(r);
    else recipesByItem.set(r.menuItemId, [r]);
  }

  const foodTypeRows = db.select().from(foodTypes).orderBy(asc(foodTypes.createdAt)).all();

  return {
    sections: sectionRows.map(toSectionDto),
    items: itemRows.map((row) => toItemDto(row, recipesByItem.get(row.id) ?? [])),
    foodTypes: foodTypeRows.map(toFoodTypeDto),
  };
}

export function createMenuSection(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: CreateSectionInput },
): MenuSectionDto {
  return db.transaction((tx) => {
    const now = Date.now();
    const existingIds = new Set(
      tx
        .select({ id: menuSections.id })
        .from(menuSections)
        .all()
        .map((r) => r.id),
    );

    let id = opts.input.id;
    if (!id) {
      const base = `x-${slugify(opts.input.label)}`;
      id = base;
      for (let n = 2; existingIds.has(id); n++) {
        id = `${base}-${n}`;
      }
    } else if (existingIds.has(id)) {
      throw new ApiError(409, "SECTION_EXISTS", `Section "${id}" already exists`);
    }

    const maxSort = tx
      .select({ max: sql<number>`COALESCE(MAX(${menuSections.sortOrder}), -1)` })
      .from(menuSections)
      .get();

    const row: typeof menuSections.$inferInsert = {
      id,
      label: opts.input.label,
      emoji: opts.input.emoji,
      photoUrl: opts.input.photoUrl,
      tint: opts.input.tint,
      foodType: opts.input.foodType,
      defaultStation: opts.input.defaultStation,
      addOnsJson: JSON.stringify(opts.input.addOns),
      costRatio: opts.input.costRatio,
      note: opts.input.note,
      sortOrder: (maxSort?.max ?? -1) + 1,
      isCustom: opts.input.isCustom ? 1 : 0,
      updatedAt: now,
    };

    tx.insert(menuSections).values(row).run();
    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_section_created",
      entityType: "menu_section",
      entityId: id,
      summary: `Created menu section "${opts.input.label}"`,
    });

    const created = tx.select().from(menuSections).where(eq(menuSections.id, id)).get()!;
    return toSectionDto(created);
  });
}

export function updateMenuSection(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string; input: UpdateSectionInput },
): MenuSectionDto {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.id, opts.id), isNull(menuSections.deletedAt)))
      .get();
    if (!existing) {
      throw new ApiError(404, "SECTION_NOT_FOUND", `Menu section "${opts.id}" not found`);
    }

    const p = opts.input;
    const values: Partial<typeof menuSections.$inferInsert> = { updatedAt: Date.now() };
    if (p.label !== undefined) values.label = p.label;
    if (p.emoji !== undefined) values.emoji = p.emoji;
    if (p.photoUrl !== undefined) values.photoUrl = p.photoUrl;
    if (p.tint !== undefined) values.tint = p.tint;
    if (p.foodType !== undefined) values.foodType = p.foodType;
    if (p.defaultStation !== undefined) values.defaultStation = p.defaultStation;
    if (p.addOns !== undefined) values.addOnsJson = JSON.stringify(p.addOns);
    if (p.costRatio !== undefined) values.costRatio = p.costRatio;
    if (p.note !== undefined) values.note = p.note;

    tx.update(menuSections).set(values).where(eq(menuSections.id, existing.id)).run();
    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_section_updated",
      entityType: "menu_section",
      entityId: existing.id,
      summary: `Updated menu section "${p.label ?? existing.label}"`,
    });

    const updated = tx.select().from(menuSections).where(eq(menuSections.id, existing.id)).get()!;
    return toSectionDto(updated);
  });
}

export function deleteMenuSection(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string },
): { id: string; deleted: true } {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.id, opts.id), isNull(menuSections.deletedAt)))
      .get();
    if (!existing) {
      throw new ApiError(404, "SECTION_NOT_FOUND", `Menu section "${opts.id}" not found`);
    }
    if (existing.isCustom === 0) {
      throw new ApiError(400, "BUILTIN_SECTION", "Built-in menu sections cannot be deleted");
    }

    const activeItem = tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(eq(menuItems.sectionId, existing.id), isNull(menuItems.deletedAt)))
      .get();
    if (activeItem) {
      throw new ApiError(409, "SECTION_NOT_EMPTY", "Move or delete dishes in this section first");
    }

    const now = Date.now();
    tx.update(menuSections)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(menuSections.id, existing.id))
      .run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_section_deleted",
      entityType: "menu_section",
      entityId: existing.id,
      summary: `Deleted menu section "${existing.label}"`,
    });

    return { id: existing.id, deleted: true };
  });
}

export function reorderMenuSections(
  db: PosDb,
  opts: { branchId: string; actorId: string; orderedIds: string[] },
): { orderedIds: string[] } {
  return db.transaction((tx) => {
    const now = Date.now();
    opts.orderedIds.forEach((id, index) => {
      tx.update(menuSections)
        .set({ sortOrder: index, updatedAt: now })
        .where(and(eq(menuSections.id, id), isNull(menuSections.deletedAt)))
        .run();
    });

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_sections_reordered",
      entityType: "menu_section",
      summary: `Reordered ${opts.orderedIds.length} menu sections`,
      meta: { orderedIds: opts.orderedIds },
    });

    return { orderedIds: opts.orderedIds };
  });
}

export function createMenuItem(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: CreateMenuItemInput },
): MenuItemDto {
  return db.transaction((tx) => {
    const section = tx
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.id, opts.input.sectionId), isNull(menuSections.deletedAt)))
      .get();
    if (!section) {
      throw new ApiError(404, "SECTION_NOT_FOUND", `Section "${opts.input.sectionId}" not found`);
    }

    const id = opts.input.id ?? newId();
    const existing = tx
      .select({ id: menuItems.id, deletedAt: menuItems.deletedAt })
      .from(menuItems)
      .where(eq(menuItems.id, id))
      .get();
    if (existing && existing.deletedAt === null) {
      throw new ApiError(409, "ITEM_EXISTS", `Menu item "${id}" already exists`);
    }

    const now = Date.now();
    const variants = opts.input.variants ?? [];
    const basePrice =
      variants.length > 0 ? Math.min(...variants.map((v) => v.price)) : opts.input.basePrice;
    const costPrice =
      opts.input.costPrice ?? Math.round((basePrice * section.costRatio) / 10) * 10;
    const dealParts = opts.input.dealParts ?? [];
    const isDeal = opts.input.isDeal ?? dealParts.length > 0;

    if (existing) {
      // Revive a previously soft-deleted item (e.g. Undo delete), preserving dish_recipes unless explicitly replaced
      tx.update(menuItems)
        .set({
          sectionId: section.id,
          name: opts.input.name,
          emoji: opts.input.emoji,
          description: opts.input.description,
          imageUrl: opts.input.imageUrl,
          basePrice,
          costPrice,
          station: opts.input.station ?? section.defaultStation,
          popular: opts.input.popular ? 1 : 0,
          soldOut: opts.input.soldOut ? 1 : 0,
          isDeal: isDeal ? 1 : 0,
          aliases: opts.input.aliases ?? "",
          variantsJson: JSON.stringify(variants),
          modifiersJson: JSON.stringify(opts.input.modifiers ?? []),
          dealPartsJson: JSON.stringify(dealParts),
          deletedAt: null,
          updatedAt: now,
        })
        .where(eq(menuItems.id, id))
        .run();
      if (opts.input.recipes !== undefined) {
        tx.delete(dishRecipes).where(eq(dishRecipes.menuItemId, id)).run();
      }
    } else {
      const minSort = tx
        .select({ min: sql<number>`COALESCE(MIN(${menuItems.sortOrder}), 1)` })
        .from(menuItems)
        .get();

      tx.insert(menuItems)
        .values({
          id,
          sectionId: section.id,
          name: opts.input.name,
          emoji: opts.input.emoji,
          description: opts.input.description,
          imageUrl: opts.input.imageUrl,
          basePrice,
          costPrice,
          station: opts.input.station ?? section.defaultStation,
          popular: opts.input.popular ? 1 : 0,
          soldOut: opts.input.soldOut ? 1 : 0,
          isDeal: isDeal ? 1 : 0,
          aliases: opts.input.aliases ?? "",
          variantsJson: JSON.stringify(variants),
          modifiersJson: JSON.stringify(opts.input.modifiers ?? []),
          dealPartsJson: JSON.stringify(dealParts),
          sortOrder: (minSort?.min ?? 1) - 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    if (opts.input.recipes !== undefined) {
      for (const r of opts.input.recipes) {
        tx.insert(dishRecipes)
          .values({
            id: newId(),
            menuItemId: id,
            variantId: r.variantId ?? null,
            stockSku: r.stockSku,
            qtyBasePerUnit: r.qtyBasePerUnit,
          })
          .run();
      }
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_item_created",
      entityType: "menu_item",
      entityId: id,
      amount: basePrice,
      summary: `Added menu item "${opts.input.name}"`,
    });

    const created = tx.select().from(menuItems).where(eq(menuItems.id, id)).get()!;
    const createdRecipes = tx.select().from(dishRecipes).where(eq(dishRecipes.menuItemId, id)).all();
    return toItemDto(created, createdRecipes);
  });
}

export function updateMenuItem(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string; input: UpdateMenuItemInput },
): MenuItemDto {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, opts.id), isNull(menuItems.deletedAt)))
      .get();
    if (!existing) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Menu item "${opts.id}" not found`);
    }

    const p = opts.input;
    if (p.sectionId !== undefined) {
      const section = tx
        .select({ id: menuSections.id })
        .from(menuSections)
        .where(and(eq(menuSections.id, p.sectionId), isNull(menuSections.deletedAt)))
        .get();
      if (!section) {
        throw new ApiError(404, "SECTION_NOT_FOUND", `Section "${p.sectionId}" not found`);
      }
    }

    const values: Partial<typeof menuItems.$inferInsert> = { updatedAt: Date.now() };
    if (p.sectionId !== undefined) values.sectionId = p.sectionId;
    if (p.name !== undefined) values.name = p.name;
    if (p.emoji !== undefined) values.emoji = p.emoji;
    if (p.description !== undefined) values.description = p.description;
    if (p.imageUrl !== undefined) values.imageUrl = p.imageUrl;
    if (p.costPrice !== undefined) values.costPrice = p.costPrice;
    if (p.station !== undefined) values.station = p.station;
    if (p.popular !== undefined) values.popular = p.popular ? 1 : 0;
    if (p.soldOut !== undefined) values.soldOut = p.soldOut ? 1 : 0;
    if (p.aliases !== undefined) values.aliases = p.aliases;
    if (p.modifiers !== undefined) values.modifiersJson = JSON.stringify(p.modifiers);
    if (p.dealParts !== undefined) {
      values.dealPartsJson = JSON.stringify(p.dealParts);
      values.isDeal = (p.isDeal ?? p.dealParts.length > 0) ? 1 : 0;
    } else if (p.isDeal !== undefined) {
      values.isDeal = p.isDeal ? 1 : 0;
    }

    if (p.variants !== undefined) {
      values.variantsJson = JSON.stringify(p.variants);
      values.basePrice =
        p.variants.length > 0
          ? Math.min(...p.variants.map((v) => v.price))
          : (p.basePrice ?? existing.basePrice);
    } else if (p.basePrice !== undefined) {
      values.basePrice = p.basePrice;
    }

    tx.update(menuItems).set(values).where(eq(menuItems.id, existing.id)).run();

    if (p.recipes !== undefined) {
      tx.delete(dishRecipes).where(eq(dishRecipes.menuItemId, existing.id)).run();
      for (const r of p.recipes) {
        tx.insert(dishRecipes)
          .values({
            id: newId(),
            menuItemId: existing.id,
            variantId: r.variantId ?? null,
            stockSku: r.stockSku,
            qtyBasePerUnit: r.qtyBasePerUnit,
          })
          .run();
      }
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_item_updated",
      entityType: "menu_item",
      entityId: existing.id,
      summary: `Updated menu item "${p.name ?? existing.name}"`,
    });

    const updated = tx.select().from(menuItems).where(eq(menuItems.id, existing.id)).get()!;
    const recipes = tx.select().from(dishRecipes).where(eq(dishRecipes.menuItemId, existing.id)).all();
    return toItemDto(updated, recipes);
  });
}

export function deleteMenuItem(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string },
): { id: string; deleted: true } {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, opts.id), isNull(menuItems.deletedAt)))
      .get();
    if (!existing) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Menu item "${opts.id}" not found`);
    }

    const now = Date.now();
    tx.update(menuItems)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(menuItems.id, existing.id))
      .run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_item_deleted",
      entityType: "menu_item",
      entityId: existing.id,
      summary: `Deleted menu item "${existing.name}"`,
    });

    return { id: existing.id, deleted: true };
  });
}

export function setMenuItemSoldOut(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string; soldOut?: boolean },
): { id: string; soldOut: boolean } {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, opts.id), isNull(menuItems.deletedAt)))
      .get();
    if (!existing) {
      throw new ApiError(404, "ITEM_NOT_FOUND", `Menu item "${opts.id}" not found`);
    }

    const nextSoldOut = opts.soldOut !== undefined ? opts.soldOut : existing.soldOut !== 1;
    tx.update(menuItems)
      .set({ soldOut: nextSoldOut ? 1 : 0, updatedAt: Date.now() })
      .where(eq(menuItems.id, existing.id))
      .run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_item_sold_out",
      entityType: "menu_item",
      entityId: existing.id,
      summary: `Marked "${existing.name}" as ${nextSoldOut ? "sold out" : "available"}`,
    });

    return { id: existing.id, soldOut: nextSoldOut };
  });
}

export function bulkAdjustMenuPrices(
  db: PosDb,
  opts: { branchId: string; actorId: string; sectionId: string; pct: number },
): { updatedCount: number; pct: number; sectionId: string; items: MenuItemDto[] } {
  return db.transaction((tx) => {
    const targets =
      opts.sectionId === "all"
        ? tx.select().from(menuItems).where(isNull(menuItems.deletedAt)).all()
        : tx
            .select()
            .from(menuItems)
            .where(and(eq(menuItems.sectionId, opts.sectionId), isNull(menuItems.deletedAt)))
            .all();

    const now = Date.now();
    const updatedRows: MenuItemRow[] = [];

    for (const item of targets) {
      const variants = parseJsonArray<Variant>(item.variantsJson).map((v) => ({
        ...v,
        price: adjustedPrice(v.price, opts.pct),
      }));
      const nextBasePrice =
        variants.length > 0
          ? Math.min(...variants.map((v) => v.price))
          : adjustedPrice(item.basePrice, opts.pct);

      tx.update(menuItems)
        .set({
          basePrice: nextBasePrice,
          variantsJson: JSON.stringify(variants),
          updatedAt: now,
        })
        .where(eq(menuItems.id, item.id))
        .run();

      updatedRows.push({
        ...item,
        basePrice: nextBasePrice,
        variantsJson: JSON.stringify(variants),
        updatedAt: now,
      });
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "menu_bulk_price",
      entityType: "menu_section",
      entityId: opts.sectionId,
      summary: `Adjusted ${updatedRows.length} prices in "${opts.sectionId}" by ${opts.pct > 0 ? "+" : ""}${opts.pct}%`,
      meta: { sectionId: opts.sectionId, pct: opts.pct, updatedCount: updatedRows.length },
    });

    return {
      updatedCount: updatedRows.length,
      pct: opts.pct,
      sectionId: opts.sectionId,
      items: updatedRows.map((r) => toItemDto(r)),
    };
  });
}

export function listFoodTypes(db: PosDb): FoodTypeDto[] {
  return db.select().from(foodTypes).orderBy(asc(foodTypes.createdAt)).all().map(toFoodTypeDto);
}

export function createFoodType(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: CreateFoodTypeInput },
): FoodTypeDto {
  return db.transaction((tx) => {
    const id = opts.input.id ?? newId();
    const now = Date.now();
    tx.insert(foodTypes)
      .values({
        id,
        name: opts.input.name,
        photoUrl: opts.input.photoUrl,
        sizesJson: JSON.stringify(opts.input.sizes),
        createdAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "food_type_created",
      entityType: "food_type",
      entityId: id,
      summary: `Created food type "${opts.input.name}"`,
    });

    const created = tx.select().from(foodTypes).where(eq(foodTypes.id, id)).get()!;
    return toFoodTypeDto(created);
  });
}
