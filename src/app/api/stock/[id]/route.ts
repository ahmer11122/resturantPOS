import type { NextRequest } from "next/server";
import { updateStockItemSchema } from "@/lib/validators/stock";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { deleteStockItem, getStockItemDetail, updateStockItem } from "@/server/services/stock";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
    }
    const { id } = await ctx.params;
    const detail = getStockItemDetail(db, auth.branchId, id);
    return ok(detail, { headers: { "Cache-Control": "no-store" } });
  },
);

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");
    const { id } = await ctx.params;
    const input = await parseJson(req, updateStockItemSchema);

    const item = updateStockItem(db, auth, id, input);
    publishPosEvent(auth.branchId, "stock.updated", {
      stockItemId: item.id,
      sku: item.sku,
      action: "updated",
    });

    return ok({ item }, { headers: { "Cache-Control": "no-store" } });
  },
);

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");
    const { id } = await ctx.params;

    const deleted = deleteStockItem(db, auth, id);
    publishPosEvent(auth.branchId, "stock.updated", {
      stockItemId: deleted.id,
      action: "deleted",
    });

    return ok(deleted, { headers: { "Cache-Control": "no-store" } });
  },
);
