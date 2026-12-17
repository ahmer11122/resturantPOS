import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { getCurrentShift } from "@/server/services/shifts";

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const current = getCurrentShift(db, auth.branchId);
  return ok(current, { headers: { "Cache-Control": "no-store" } });
});
