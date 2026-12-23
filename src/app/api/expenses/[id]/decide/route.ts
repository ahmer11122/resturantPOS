import type { NextRequest } from "next/server";
import { decideExpenseSchema } from "@/lib/validators/expenses";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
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
      if (!result.replayed) {
        publishPosEvent(auth.branchId, "expense.updated", {
          id: result.body.expense.id,
          action: "decided",
          status: result.body.expense.status,
        });
        if (result.body.cashDrawerMoveId) {
          publishPosEvent(auth.branchId, "shift.updated", {
            reason: "expense_paid",
            expenseId: result.body.expense.id,
          });
        }
        if (result.body.notificationEvent === "created") {
          publishPosEvent(auth.branchId, "notification.created", {
            kind: "expense_pending",
            entityId: result.body.expense.id,
          });
        } else if (result.body.notificationEvent === "resolved") {
          publishPosEvent(auth.branchId, "notification.updated", {
            kind: "expense_pending",
            entityId: result.body.expense.id,
            resolved: true,
          });
        }
      }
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
    publishPosEvent(auth.branchId, "expense.updated", {
      id: result.expense.id,
      action: "decided",
      status: result.expense.status,
    });
    if (result.cashDrawerMoveId) {
      publishPosEvent(auth.branchId, "shift.updated", {
        reason: "expense_paid",
        expenseId: result.expense.id,
      });
    }
    if (result.notificationEvent === "created") {
      publishPosEvent(auth.branchId, "notification.created", {
        kind: "expense_pending",
        entityId: result.expense.id,
      });
    } else if (result.notificationEvent === "resolved") {
      publishPosEvent(auth.branchId, "notification.updated", {
        kind: "expense_pending",
        entityId: result.expense.id,
        resolved: true,
      });
    }
    return ok({ expense: result.expense }, { headers: { "Cache-Control": "no-store" } });
  },
);
