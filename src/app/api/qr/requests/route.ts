import type { NextRequest } from "next/server";
import { createQrRequestSchema } from "@/lib/validators/qr";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createQrRequest, listBranchQrRequests } from "@/server/services/qr";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const requests = listBranchQrRequests(db, auth.branchId);
  return ok({ requests }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const input = await parseJson(req, createQrRequestSchema);
  const result = createQrRequest(db, { input });

  if (!result.deduplicated) {
    publishPosEvent(result.branchId, "qr.request.created", {
      requestId: result.request.id,
      tableNo: result.tableNo,
      kind: result.request.kind,
    });
    if (result.tableUpdated) {
      publishPosEvent(result.branchId, "table.updated", {
        tableId: result.tableId,
        tableNo: result.tableNo,
        status: result.tableStatus,
      });
    }
    if (result.notificationCreated && result.notificationKind) {
      publishPosEvent(result.branchId, "notification.created", {
        kind: result.notificationKind,
        entityId: result.request.id,
        tableNo: result.tableNo,
      });
    }
  }

  return ok(
    { request: result.request, deduplicated: result.deduplicated },
    {
      status: result.deduplicated ? 200 : 201,
      headers: { "Cache-Control": "no-store" },
    },
  );
});
