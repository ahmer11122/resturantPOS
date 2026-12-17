import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { listBills } from "@/server/services/bills";

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"reports\" is required");
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status") ?? undefined;
  const businessDate = sp.get("businessDate") ?? undefined;
  const shiftId = sp.get("shiftId") ?? undefined;
  const limitRaw = sp.get("limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;

  const bills = listBills(db, auth.branchId, {
    status,
    businessDate,
    shiftId,
    limit: Number.isFinite(limit) ? limit : undefined,
  });

  return ok({ bills }, { headers: { "Cache-Control": "no-store" } });
});
