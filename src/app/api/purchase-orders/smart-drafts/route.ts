import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { createSmartDraftPurchaseOrders } from "@/server/services/smart-ops";

const smartDraftsSchema = z.object({
  supplierId: z.string().trim().min(1).max(64).optional(),
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");

  const rawText = await req.text();
  let rawBody: unknown = {};
  if (rawText.trim()) {
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
    }
  }
  const { supplierId } = smartDraftsSchema.parse(rawBody);
  const result = createSmartDraftPurchaseOrders(db, auth, supplierId);

  if (result.created.length > 0) {
    publishPosEvent(auth.branchId, "stock.updated", {
      action: "smart_po_drafts_created",
      count: result.created.length,
    });
  }

  return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
