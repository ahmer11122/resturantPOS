import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, hashPayload, ok, withHandler, withIdempotency } from "@/server/http";
import { receivePurchaseOrder, receivePurchaseOrderTx } from "@/server/services/stock";

const receivePoSchema = z.object({
  lines: z
    .array(
      z
        .object({
          stockItemId: z.string().trim().min(1),
          receivedQty: z.number().finite().min(0).optional(),
          receivedQtyBase: z.number().int().min(0).optional(),
        })
        .refine((l) => l.receivedQty !== undefined || l.receivedQtyBase !== undefined, {
          message: "Provide receivedQty or receivedQtyBase for each line",
        }),
    )
    .optional(),
});

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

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
    const input = receivePoSchema.parse(rawBody);
    const idemKey = req.headers.get("idempotency-key")?.trim();

    if (idemKey) {
      const result = withIdempotency(
        db,
        {
          key: idemKey,
          branchId: auth.branchId,
          route: `POST /api/purchase-orders/${id}/receive`,
          actorId: auth.member.id,
          requestHash: hashPayload({ poId: id, input }),
          successStatus: 200,
        },
        (tx) => receivePurchaseOrderTx(tx, auth, id, { ...input, batchKey: idemKey }),
      );

      if (!result.replayed) {
        publishPosEvent(auth.branchId, "stock.updated", {
          poId: result.body.purchaseOrder.id,
          poNo: result.body.purchaseOrder.poNo,
          status: result.body.purchaseOrder.status,
          action:
            result.body.purchaseOrder.status === "partial"
              ? "po_partially_received"
              : "po_received",
        });
      }

      return ok(result.body, {
        status: result.status,
        headers: {
          "Cache-Control": "no-store",
          ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
        },
      });
    }

    const result = receivePurchaseOrder(db, auth, id, input);

    publishPosEvent(auth.branchId, "stock.updated", {
      poId: result.purchaseOrder.id,
      poNo: result.purchaseOrder.poNo,
      status: result.purchaseOrder.status,
      action:
        result.purchaseOrder.status === "partial" ? "po_partially_received" : "po_received",
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
