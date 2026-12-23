import type { NextRequest } from "next/server";
import { settleRiderCodSchema } from "@/lib/validators/delivery";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { getRiderCodSummary, settleRiderCodTx } from "@/server/services/delivery";

function requireReconciliationPerm(auth: ReturnType<typeof requireAuth>): void {
  if (
    !auth.perms.has("orders") &&
    !auth.perms.has("drawer") &&
    !auth.perms.has("dayClose")
  ) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "Permission \"orders\", \"drawer\", or \"dayClose\" is required",
    );
  }
}

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requireReconciliationPerm(auth);
  const shiftId = req.nextUrl.searchParams.get("shiftId");
  const summary = getRiderCodSummary(db, auth, shiftId);
  return ok(summary, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requireReconciliationPerm(auth);

  const input = await parseJson(req, settleRiderCodSchema);
  const key = req.headers.get("idempotency-key") ?? "";

  const result = withIdempotency(
    db,
    {
      key,
      branchId: auth.branchId,
      route: "POST /api/delivery/reconciliation",
      actorId: auth.member.id,
      requestHash: hashPayload(input),
      successStatus: 201,
    },
    (tx) =>
      settleRiderCodTx(tx, {
        auth,
        riderId: input.riderId,
        submittedCash: input.submittedCash,
        note: input.note,
      }),
  );

  if (!result.replayed) {
    publishPosEvent(auth.branchId, "delivery.updated", {
      action: "rider.settled",
      riderId: result.body.settlement.riderId,
      settlementId: result.body.settlement.id,
      orderIds: result.body.orderIds,
    });
    publishPosEvent(auth.branchId, "shift.updated", {
      shiftId: result.body.shiftId,
      action: "rider.cod.settled",
      settlementId: result.body.settlement.id,
    });
  }

  return ok(result.body, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store",
      ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
    },
  });
});
