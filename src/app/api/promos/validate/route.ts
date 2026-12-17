import type { NextRequest } from "next/server";
import { validatePromoSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { validatePromoCode } from "@/server/services/orders";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");

  const input = await parseJson(req, validatePromoSchema);
  const promo = validatePromoCode(db, auth.branchId, input.code, input.subtotal);
  return ok({ promo }, { headers: { "Cache-Control": "no-store" } });
});
