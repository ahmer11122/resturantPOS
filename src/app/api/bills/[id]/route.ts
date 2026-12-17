import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { getBillById } from "@/server/services/bills";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"reports\" is required");
    }

    const { id } = await ctx.params;
    const bill = getBillById(db, auth.branchId, id);
    return ok({ bill }, { headers: { "Cache-Control": "no-store" } });
  },
);
