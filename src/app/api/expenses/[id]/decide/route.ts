import type { NextRequest } from "next/server";
import { decideExpenseSchema } from "@/lib/validators/expenses";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { decideExpenseTx } from "@/server/services/expenses";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, decideExpenseSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const idemKey = req.headers.get("idempotency-key")?.trim() ?? "";

    if (idemKey) {
      const result = withIdempotency(
        db,
        {
          key: idemKey,
          branchId: auth.branchId,
          route: `POST /api/expenses/${id}/decide`,
          actorId: auth.member.id,
          requestHash: hashPayload({ id, ...input }),
          successStatus: 200,
        },
        (tx) => decideExpenseTx(tx, { auth, expenseId: id, input, approvalToken }),
      );
      return ok(
        { expense: result.body.expense },
        {
          status: result.status,
          headers: {
            "Cache-Control": "no-store",
            ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
          },
        },
      );
    }

    const result = db.transaction((tx) =>
      decideExpenseTx(tx, { auth, expenseId: id, input, approvalToken }),
    );
    return ok({ expense: result.expense }, { headers: { "Cache-Control": "no-store" } });
  },
);
