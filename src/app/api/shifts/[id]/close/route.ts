import type { NextRequest } from "next/server";
import { closeShiftSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { closeShift } from "@/server/services/shifts";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "dayClose");

    const { id } = await ctx.params;
    const input = await parseJson(req, closeShiftSchema);
    const result = closeShift(db, { auth, shiftId: id, input });
    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
