import type { NextRequest } from "next/server";
import { payCustomerCreditSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { payCustomerCreditTx } from "@/server/services/customers";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, payCustomerCreditSchema);
    const key = req.headers.get("idempotency-key") ?? "";

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/customers/${id}/pay-credit`,
        actorId: auth.member.id,
        requestHash: hashPayload({ customerId: id, input }),
        successStatus: 200,
      },
      (tx) => payCustomerCreditTx(tx, { auth, customerId: id, input }),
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
