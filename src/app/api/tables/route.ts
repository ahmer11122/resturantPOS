import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { getFloorLayout } from "@/server/services/tables";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const data = getFloorLayout(db, auth.branchId);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
