import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { markQrRequestDone } from "@/server/services/qr";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;

    const { request, notificationResolved } = markQrRequestDone(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      requestId: id,
    });

    publishPosEvent(auth.branchId, "qr.request.updated", {
      requestId: request.id,
      tableNo: request.table,
      kind: request.kind,
      done: true,
    });

    if (notificationResolved) {
      publishPosEvent(auth.branchId, "notification.updated", {
        kind: "qr_request",
        entityId: request.id,
        tableNo: request.table,
      });
    }

    return ok({ request }, { headers: { "Cache-Control": "no-store" } });
  },
);
