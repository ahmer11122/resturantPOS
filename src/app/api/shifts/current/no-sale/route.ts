import { z } from "zod";
import type { NextRequest } from "next/server";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { kickDrawerForBranch } from "@/server/print/escpos";
import { recordCashDrawerMove, requireOpenShift } from "@/server/services/shifts";

const noSaleSchema = z.object({
  reason: z.string().trim().max(240).optional().default("No sale"),
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const shift = requireOpenShift(db, auth.branchId);

  const rawText = await req.text();
  let rawBody: unknown = {};
  if (rawText.trim()) {
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
    }
  }
  const input = noSaleSchema.parse(rawBody);
  const approvalToken = getApprovalTokenHeader(req);

  // Strictly synchronous transaction: records cash_drawer_moves(kind='no_sale') + audit_logs
  // and publishes `shift.updated` after commit.
  const result = recordCashDrawerMove(db, {
    auth,
    shiftId: shift.id,
    input: { kind: "no_sale", amount: 0, reason: input.reason || "No sale" },
    approvalToken,
  });

  // Hardware drawer pulse runs strictly AFTER commit.
  const drawerKick = await kickDrawerForBranch(db, auth.branchId);

  return ok(
    {
      move: result.move,
      report: result.report,
      drawerKick,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
});
