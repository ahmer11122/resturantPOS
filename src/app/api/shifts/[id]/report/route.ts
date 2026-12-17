import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { buildShiftReport } from "@/server/services/shifts";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("dayClose") && !auth.perms.has("reports") && !auth.perms.has("orders")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"dayClose\", \"reports\", or \"orders\" is required");
    }

    const { id } = await ctx.params;
    const report = buildShiftReport(db, auth.branchId, id);
    return ok({ report }, { headers: { "Cache-Control": "no-store" } });
  },
);
