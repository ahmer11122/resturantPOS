import type { NextRequest } from "next/server";
import { openShiftSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { openShift } from "@/server/services/shifts";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "dayClose");

  const input = await parseJson(req, openShiftSchema);
  const result = openShift(db, { auth, input });
  return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
