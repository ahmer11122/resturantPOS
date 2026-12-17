import type { NextRequest } from "next/server";
import { createOrderSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { createOrderTx } from "@/server/services/orders";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");

  const input = await parseJson(req, createOrderSchema);
  const key = req.headers.get("idempotency-key") ?? "";
  const requestHash = hashPayload(input);

  const result = withIdempotency(
    db,
    {
      key,
      branchId: auth.branchId,
      route: "POST /api/orders",
      actorId: auth.member.id,
      requestHash,
      successStatus: 201,
    },
    (tx) => createOrderTx(tx, { auth, input }),
  );

  return ok(result.body, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store",
      ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
    },
  });
});
