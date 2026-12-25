import { z } from "zod";
import { KDS_STATIONS } from "@/lib/permissions";

export const stationSchema = z.enum(KDS_STATIONS);

export const addOnSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  price: z.number().int().min(0).max(1_000_000),
});

export const variantSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  price: z.number().int().min(0).max(1_000_000),
});

export const modifierOptionSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  price: z.number().int().min(0).max(1_000_000),
});

export const modifierGroupSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  type: z.enum(["single", "multi"]),
  required: z.boolean().optional(),
  options: z.array(modifierOptionSchema).min(1),
});

export const dealPartSchema = z.object({
  itemId: z.string().trim().min(1).max(64),
  variantId: z.string().trim().min(1).max(64).optional(),
  qty: z.number().int().min(1).max(100),
});

export const dishRecipeInputSchema = z.object({
  variantId: z.string().trim().min(1).max(64).nullable().optional(),
  stockSku: z.string().trim().min(1).max(64),
  qtyBasePerUnit: z.number().int().positive().max(10_000_000),
});

export const safeMediaUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => {
    if (!val) return true;
    const lower = val.toLowerCase();
    if (
      lower.startsWith("blob:") ||
      lower.startsWith("data:") ||
      lower.startsWith("javascript:") ||
      lower.startsWith("vbscript:") ||
      lower.startsWith("file:")
    ) {
      return false;
    }
    if (val.includes("\\") || /%5c/i.test(val) || /%2e%2e/i.test(val) || /(?:^|\/)\.\.(?:\/|$)/.test(val)) {
      return false;
    }
    if (val.startsWith("/api/uploads/")) {
      return /^\/api\/uploads\/[a-zA-Z0-9_-]+\.(webp|png|jpg)$/.test(val);
    }
    if (val.startsWith("/images/")) {
      return /^\/images\/[a-zA-Z0-9_./-]+$/.test(val) && !val.includes("..");
    }
    if (lower.startsWith("https://") || lower.startsWith("http://")) {
      try {
        const parsed = new URL(val);
        return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.host);
      } catch {
        return false;
      }
    }
    return false;
  }, "Invalid image URL");

export const createSectionSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  label: z.string().trim().min(1).max(80),
  emoji: z.string().trim().min(1).max(16).optional().default("🍽️"),
  photoUrl: safeMediaUrlSchema.optional().default(""),
  tint: z.string().trim().max(32).optional().default(""),
  foodType: z.string().trim().min(1).max(40).optional().default("desi"),
  defaultStation: stationSchema.optional().default("Kitchen"),
  addOns: z.array(addOnSchema).optional().default([]),
  costRatio: z.number().min(0).max(1).optional().default(0.35),
  note: z.string().trim().max(240).optional().default(""),
  isCustom: z.boolean().optional().default(true),
});

export const updateSectionSchema = createSectionSchema.partial().omit({ id: true });

export const reorderSectionsSchema = z.object({
  orderedIds: z.array(z.string().trim().min(1).max(64)).min(1),
});

export const createMenuItemSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  sectionId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  emoji: z.string().trim().min(1).max(16).optional().default("🍛"),
  description: z.string().trim().max(400).optional().default(""),
  imageUrl: safeMediaUrlSchema.optional().default(""),
  basePrice: z.number().int().min(0).max(1_000_000),
  costPrice: z.number().int().min(0).max(1_000_000).optional(),
  station: stationSchema.optional(),
  popular: z.boolean().optional().default(false),
  soldOut: z.boolean().optional().default(false),
  isDeal: z.boolean().optional(),
  aliases: z.string().trim().max(300).optional().default(""),
  variants: z.array(variantSchema).optional().default([]),
  modifiers: z.array(modifierGroupSchema).optional().default([]),
  dealParts: z.array(dealPartSchema).optional().default([]),
  recipes: z.array(dishRecipeInputSchema).optional(),
});

export const updateMenuItemSchema = createMenuItemSchema.partial().omit({ id: true });

export const soldOutBodySchema = z.object({
  soldOut: z.boolean().optional(),
});

export const bulkPriceSchema = z.object({
  sectionId: z.string().trim().min(1).max(64).default("all"),
  pct: z
    .number()
    .finite()
    .refine((n) => n !== 0 && n > -50 && n <= 100, "Percentage must be between -49 and +100 (non-zero)"),
});

export const createFoodTypeSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(80),
  photoUrl: safeMediaUrlSchema.optional().default(""),
  sizes: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
});

export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;
export type BulkPriceInput = z.infer<typeof bulkPriceSchema>;
export type CreateFoodTypeInput = z.infer<typeof createFoodTypeSchema>;
