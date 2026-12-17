import type { NextRequest } from "next/server";
import { validateVoucherSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { validateGiftVoucher } from "@/server/services/orders";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");

  const input = await parseJson(req, validateVoucherSchema);
  const voucher = validateGiftVoucher(db, auth.branchId, input.code);
  return ok({ voucher }, { headers: { "Cache-Control": "no-store" } });
});
