import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { rotateTableQrToken } from "@/server/services/qr";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (auth.member.role !== "manager" && !auth.perms.has("staff") && !auth.perms.has("menu")) {
      throw new ApiError(403, "FORBIDDEN", "Permission to rotate table QR tokens is required");
    }

    const { id } = await ctx.params;
    const rotated = rotateTableQrToken(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      tableId: id,
    });

    publishPosEvent(auth.branchId, "qr.token.rotated", {
      tableId: rotated.id,
      tableNo: rotated.tableNo,
    });
    publishPosEvent(auth.branchId, "table.updated", {
      tableId: rotated.id,
      tableNo: rotated.tableNo,
    });

    return ok(rotated, { headers: { "Cache-Control": "no-store" } });
  },
);
