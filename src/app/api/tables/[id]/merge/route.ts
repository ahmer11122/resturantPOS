import type { NextRequest } from "next/server";
import { mergeTablesSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { mergeTables } from "@/server/services/tables";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const { secondaryTableIds } = await parseJson(req, mergeTablesSchema);
    const data = mergeTables(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      primaryTableId: id,
      secondaryTableIds,
    });
    publishPosEvent(auth.branchId, "table.updated", { primaryTableId: id, secondaryTableIds });
    return ok(data);
  },
);
