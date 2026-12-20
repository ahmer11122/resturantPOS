import type { NextRequest } from "next/server";
import { canAccessOverview } from "@/lib/report-defs";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { getOverviewReport } from "@/server/services/reports-sales";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!canAccessOverview(auth.perms)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to view overview is required");
  }

  const data = getOverviewReport(db, { auth });
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
