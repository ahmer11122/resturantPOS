import type { NextRequest } from "next/server";
import { refundBillSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import {
  ApiError,
  hashPayload,
  ok,
  parseJson,
  withHandler,
  withIdempotency,
} from "@/server/http";
import { refundBillTx } from "@/server/services/bills";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("refunds")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"refunds\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, refundBillSchema);
    const key = req.headers.get("idempotency-key") ?? "";
    const approvalToken = getApprovalTokenHeader(req);

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/bills/${id}/refund`,
        actorId: auth.member.id,
        requestHash: hashPayload({ billId: id, input }),
        successStatus: 200,
      },
      (tx) => refundBillTx(tx, { auth, billId: id, input, approvalToken }),
    );

    return ok(result.body, {
      status: result.status,
      headers: {
        "Cache-Control": "no-store",
        ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
      },
    });
  },
);
