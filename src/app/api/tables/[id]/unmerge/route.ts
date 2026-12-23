import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { unmergeTables } from "@/server/services/tables";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const data = unmergeTables(db, { auth, tableId: id });
    publishPosEvent(auth.branchId, "table.updated", {
      tableId: id,
      primaryTableId: data.primaryTableId,
      releasedTableIds: data.releasedTables.map((t) => t.id),
    });
    return ok(data);
  },
);
