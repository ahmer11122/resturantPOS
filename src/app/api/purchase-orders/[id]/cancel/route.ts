import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { cancelPurchaseOrder } from "@/server/services/stock";

const cancelPoSchema = z.object({
  reason: z.string().trim().max(300).optional().default(""),
});

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

    const { id } = await ctx.params;
    const rawText = await req.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
      }
    }
    const { reason } = cancelPoSchema.parse(rawBody);
    const purchaseOrder = cancelPurchaseOrder(db, auth, id, reason);

    publishPosEvent(auth.branchId, "stock.updated", {
      poId: purchaseOrder.id,
      poNo: purchaseOrder.poNo,
      status: purchaseOrder.status,
      action: "po_cancelled",
    });

    return ok({ purchaseOrder }, { headers: { "Cache-Control": "no-store" } });
  },
);
