import type { NextRequest } from "next/server";
import { createSupplierSchema } from "@/lib/validators/stock";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { createSupplier, listSuppliers } from "@/server/services/stock";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
  }
  const suppliers = listSuppliers(db, auth.branchId);
  return ok({ suppliers }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");

  const input = await parseJson(req, createSupplierSchema);
  const supplier = createSupplier(db, auth, input);

  publishPosEvent(auth.branchId, "stock.updated", {
    supplierId: supplier.id,
    action: "supplier_created",
  });

  return ok({ supplier }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
