import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  recordReservationDeposit,
  recordReservationDepositSchema,
} from "@/server/services/reservations";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, recordReservationDepositSchema);
    const updated = recordReservationDeposit(db, { auth, id, input });
    return ok(updated, { headers: { "Cache-Control": "no-store" } });
  },
);
