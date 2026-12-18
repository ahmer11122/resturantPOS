import type { NextRequest } from "next/server";
import { createPurchaseOrderSchema } from "@/lib/validators/stock";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { createPurchaseOrder, listPurchaseOrders } from "@/server/services/stock";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
  }
  const purchaseOrders = listPurchaseOrders(db, auth.branchId);
  return ok({ purchaseOrders }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");

  const input = await parseJson(req, createPurchaseOrderSchema);
  const purchaseOrder = createPurchaseOrder(db, auth, input);

  publishPosEvent(auth.branchId, "stock.updated", {
    poId: purchaseOrder.id,
    poNo: purchaseOrder.poNo,
    action: "po_created",
  });

  return ok({ purchaseOrder }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
