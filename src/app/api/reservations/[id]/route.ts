import type { NextRequest } from "next/server";
import { updateReservationSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateReservation } from "@/server/services/reservations";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const patch = await parseJson(req, updateReservationSchema);
    const updated = updateReservation(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      id,
      patch,
    });
    return ok(updated);
  },
);
