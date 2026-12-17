import type { NextRequest } from "next/server";
import { payOrderSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { payAndCloseOrderTx } from "@/server/services/orders";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, payOrderSchema);
    const key = req.headers.get("idempotency-key") ?? "";
    const approvalToken = getApprovalTokenHeader(req);

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/orders/${id}/pay`,
        actorId: auth.member.id,
        requestHash: hashPayload({ orderId: id, input }),
        successStatus: 200,
      },
      (tx) => payAndCloseOrderTx(tx, { auth, orderId: id, input, approvalToken }),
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
