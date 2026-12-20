import type { NextRequest } from "next/server";
import { payExpenseSchema } from "@/lib/validators/expenses";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { payExpenseTx } from "@/server/services/expenses";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, payExpenseSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const idemKey = req.headers.get("idempotency-key")?.trim() ?? "";

    if (idemKey) {
      const result = withIdempotency(
        db,
        {
          key: idemKey,
          branchId: auth.branchId,
          route: `POST /api/expenses/${id}/pay`,
          actorId: auth.member.id,
          requestHash: hashPayload({ id, ...input }),
          successStatus: 200,
        },
        (tx) => payExpenseTx(tx, { auth, expenseId: id, input, approvalToken }),
      );
      return ok(
        { expense: result.body.expense, payment: result.body.payment },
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
      payExpenseTx(tx, { auth, expenseId: id, input, approvalToken }),
    );
    return ok(
      { expense: result.expense, payment: result.payment },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
