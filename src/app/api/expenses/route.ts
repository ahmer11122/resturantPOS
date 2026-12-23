import type { NextRequest } from "next/server";
import { createExpenseSchema, updateExpenseSchema } from "@/lib/validators/expenses";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import {
  canReadExpenses,
  canSubmitExpenseRequest,
  createExpenseTx,
  deleteExpense,
  listBranchExpenses,
  updateExpense,
} from "@/server/services/expenses";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!canReadExpenses(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to view expenses is required");
  }
  const data = listBranchExpenses(db, auth.branchId);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!canSubmitExpenseRequest(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to submit expenses is required");
  }

  const input = await parseJson(req, createExpenseSchema);
  const approvalToken = getApprovalTokenHeader(req);
  const idemKey = req.headers.get("idempotency-key")?.trim() ?? "";

  if (idemKey) {
    const result = withIdempotency(
      db,
      {
        key: idemKey,
        branchId: auth.branchId,
        route: "POST /api/expenses",
        actorId: auth.member.id,
        requestHash: hashPayload(input),
        successStatus: 201,
      },
      (tx) => createExpenseTx(tx, { auth, input, approvalToken }),
    );
    if (!result.replayed) {
      publishPosEvent(auth.branchId, "expense.updated", {
        id: result.body.expense.id,
        action: "created",
        status: result.body.expense.status,
      });
      if (result.body.cashDrawerMoveId) {
        publishPosEvent(auth.branchId, "shift.updated", {
          reason: "expense_paid",
          expenseId: result.body.expense.id,
        });
      }
      if (result.body.notificationCreated) {
        publishPosEvent(auth.branchId, "notification.created", {
          kind: "expense_pending",
          entityId: result.body.expense.id,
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

  const created = db.transaction((tx) => createExpenseTx(tx, { auth, input, approvalToken }));
  publishPosEvent(auth.branchId, "expense.updated", {
    id: created.expense.id,
    action: "created",
    status: created.expense.status,
  });
  if (created.cashDrawerMoveId) {
    publishPosEvent(auth.branchId, "shift.updated", {
      reason: "expense_paid",
      expenseId: created.expense.id,
    });
  }
  if (created.notificationCreated) {
    publishPosEvent(auth.branchId, "notification.created", {
      kind: "expense_pending",
      entityId: created.expense.id,
    });
  }
  return ok(
    { expense: created.expense },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
});

export const PATCH = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const input = await parseJson(req, updateExpenseSchema);
  const expense = updateExpense(db, { auth, input });
  return ok({ expense }, { headers: { "Cache-Control": "no-store" } });
});

export const DELETE = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const id = req.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) {
    throw new ApiError(400, "MISSING_EXPENSE_ID", "Expense id query parameter is required");
  }
  const result = deleteExpense(db, { auth, expenseId: id });
  return ok(result, { headers: { "Cache-Control": "no-store" } });
});
