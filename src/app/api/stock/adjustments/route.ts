import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { listStockAdjustments } from "@/server/services/stock";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
  }

  const sp = req.nextUrl.searchParams;
  const data = listStockAdjustments(db, auth.branchId, {
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
    kind: sp.get("kind") ?? undefined,
    q: sp.get("q") ?? undefined,
  });

  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
