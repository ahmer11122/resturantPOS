import type { NextRequest } from "next/server";
import { updateTableStatusSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateTableStatus } from "@/server/services/tables";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const input = await parseJson(req, updateTableStatusSchema);
    const updated = updateTableStatus(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      tableId: id,
      input,
    });
    publishPosEvent(auth.branchId, "table.updated", { tableId: id });
    return ok(updated);
  },
);
