import type { NextRequest } from "next/server";
import { transferTableSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { transferTable } from "@/server/services/tables";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const { toTableId } = await parseJson(req, transferTableSchema);
    const data = transferTable(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      fromTableId: id,
      toTableId,
    });
    publishPosEvent(auth.branchId, "table.updated", { fromTableId: id, toTableId });
    return ok(data);
  },
);
