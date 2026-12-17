import type { NextRequest } from "next/server";
import { sendRoundSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, hashPayload, ok, withHandler, withIdempotency } from "@/server/http";
import { sendOrderRoundTx } from "@/server/services/orders";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;

    const rawText = await req.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
      }
    }
    const input = sendRoundSchema.parse(rawBody);
    const key = req.headers.get("idempotency-key") ?? "";
    const requestHash = hashPayload({ orderId: id, ...input });

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/orders/${id}/send-round`,
        actorId: auth.member.id,
        requestHash,
        successStatus: 200,
      },
      (tx) => sendOrderRoundTx(tx, { auth, orderId: id, input }),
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
