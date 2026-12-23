import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { getMenuItemRecipe, replaceMenuItemRecipe } from "@/server/services/stock";

const replaceRecipeSchema = z.object({
  variantId: z.string().trim().min(1).max(64).nullable().optional(),
  applyCostToDish: z.boolean().optional().default(false),
  lines: z
    .array(
      z
        .object({
          stockSku: z.string().trim().min(1, "Ingredient SKU is required").max(64),
          qty: z.number().finite().positive("Quantity must be greater than zero").optional(),
          qtyBasePerUnit: z.number().int().positive("Base quantity must be greater than zero").optional(),
        })
        .refine((l) => l.qty !== undefined || l.qtyBasePerUnit !== undefined, {
          message: "Each recipe line must include qty or qtyBasePerUnit",
        }),
    )
    .max(200),
});

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
    }

    const { id } = await ctx.params;
    const data = getMenuItemRecipe(db, auth.branchId, id);
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);

export const PUT = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

    const { id } = await ctx.params;
    const input = await parseJson(req, replaceRecipeSchema);
    const result = replaceMenuItemRecipe(db, auth, id, input);

    publishPosEvent(auth.branchId, "menu.updated", {
      action: "recipe_updated",
      itemId: id,
      costApplied: result.costApplied,
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
