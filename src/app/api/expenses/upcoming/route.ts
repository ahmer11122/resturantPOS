import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { canReadExpenses, getUpcomingBranchBills } from "@/server/services/expenses";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!canReadExpenses(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to view upcoming bills is required");
  }
  const data = getUpcomingBranchBills(db, auth.branchId);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
